import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const DBUS_PROPS_IFACE = 'org.freedesktop.DBus.Properties';

function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0)
        return '0:00';

    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const secStr = secs < 10 ? `0${secs}` : `${secs}`;

    if (hrs > 0) {
        const minStr = mins < 10 ? `0${mins}` : `${mins}`;
        return `${hrs}:${minStr}:${secStr}`;
    }
    return `${mins}:${secStr}`;
}

function unpackVariant(value) {
    if (value && typeof value.deepUnpack === 'function')
        return value.deepUnpack();
    return value;
}

/**
 * Aprimora uma MediaMessage nativa do GNOME Shell:
 * - Move os botões de controle (voltar / pausar / passar) para baixo da capa+título,
 *   liberando largura total para o nome da música e artista.
 * - Adiciona barra de progresso interativa (seek) + tempos via MPRIS2 D-Bus.
 * - Timer de progresso só roda enquanto o menu está aberto e a mídia está tocando.
 */
export class MediaMessageEnhancer {
    constructor(mediaMessage, isMenuOpenFn) {
        this._msg = mediaMessage;
        this._player = mediaMessage?._player ?? null;
        this._isMenuOpen = isMenuOpenFn;

        this._destroyed = false;
        this._lengthUs = 0;
        this._positionUs = 0;
        this._trackId = null;
        this._canSeek = false;
        this._rate = 1.0;

        this._isDragging = false;
        this._updatingSlider = false;
        this._tickId = 0;
        this._seekedSubId = 0;
        this._signals = [];

        this._origControlsParent = null;
        this._origControlsIndex = -1;
        this._footer = null;
        this._progressRow = null;
        this._elapsedLabel = null;
        this._durationLabel = null;
        this._slider = null;

        if (!this._msg || !this._player)
            return;

        this._setup();
    }

    _connect(obj, signal, handler) {
        if (!obj)
            return;
        const id = obj.connect(signal, handler);
        this._signals.push({obj, id});
    }

    _getBusName() {
        const proxy = this._player?._playerProxy;
        return proxy?.g_name_owner || proxy?.g_name || null;
    }

    _setup() {
        const vbox = this._msg.get_child();
        const mediaControls = this._msg._mediaControls;
        if (!vbox || !mediaControls)
            return;

        this._msg.add_style_class_name('qsu-media-message');

        // Footer sem bloqueio de eventos para que os botões nativos (⏮ ⏸ ⏭) e o Slider recebam cliques normalmente
        this._footer = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'qsu-media-footer',
            x_expand: true,
        });

        // Linha de progresso: tempo atual + slider + duração total
        this._progressRow = new St.BoxLayout({
            style_class: 'qsu-media-progress-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });

        this._elapsedLabel = new St.Label({
            style_class: 'qsu-media-time',
            text: '0:00',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._slider = new Slider(0);
        this._slider.add_style_class_name('qsu-media-slider');
        this._slider.x_expand = true;
        this._slider.y_align = Clutter.ActorAlign.CENTER;

        this._durationLabel = new St.Label({
            style_class: 'qsu-media-time',
            text: '0:00',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._progressRow.add_child(this._elapsedLabel);
        this._progressRow.add_child(this._slider);
        this._progressRow.add_child(this._durationLabel);
        this._footer.add_child(this._progressRow);

        // Reparentar os controles nativos (⏮ ⏸ ⏭) para o canto direito do cabeçalho ("🎵 App")
        this._origControlsParent = mediaControls.get_parent();
        if (this._origControlsParent) {
            this._origControlsIndex = this._origControlsParent.get_children().indexOf(mediaControls);
            this._origControlsParent.remove_child(mediaControls);
        }

        mediaControls.add_style_class_name('qsu-media-controls');
        mediaControls.x_expand = false;
        mediaControls.x_align = Clutter.ActorAlign.END;
        mediaControls.y_align = Clutter.ActorAlign.CENTER;

        const header = this._msg._header;
        if (header) {
            if (header.expandButton && header.expandButton.get_parent() === header)
                header.insert_child_below(mediaControls, header.expandButton);
            else
                header.add_child(mediaControls);
        } else {
            this._footer.add_child(mediaControls);
        }

        // Ocultar footer inteiro quando a mídia não tiver duração (ex.: stream/rádio ao vivo)
        this._footer.visible = false;

        // Inserir footer (somente barra de progresso) antes do _actionBin (ou ao final do vbox)
        if (this._msg._actionBin && this._msg._actionBin.get_parent() === vbox)
            vbox.insert_child_below(this._footer, this._msg._actionBin);
        else
            vbox.add_child(this._footer);

        // Eventos do slider (arrastar ou rolar rodinha)
        this._connect(this._slider, 'drag-begin', () => {
            this._isDragging = true;
        });

        this._connect(this._slider, 'notify::value', () => {
            if (this._updatingSlider || this._lengthUs <= 0)
                return;
            const previewUs = Math.round(this._slider.value * this._lengthUs);
            this._elapsedLabel.text = formatTime(previewUs / 1_000_000);

            // Scroll do mouse no slider (fora de drag) aplica seek imediatamente
            if (!this._isDragging && this._canSeek)
                this._seekToUs(previewUs);
        });

        this._connect(this._slider, 'drag-end', () => {
            this._isDragging = false;
            if (this._lengthUs > 0 && this._canSeek) {
                const targetUs = Math.round(this._slider.value * this._lengthUs);
                this._seekToUs(targetUs);
            }
        });

        // Atualizar quando o player mudar faixa ou estado (Playing/Paused)
        this._connect(this._player, 'changed', () => {
            if (this._destroyed)
                return;
            this._readMetadataFromProxy();
            this._fetchPositionAsync();
            this._syncTimer();
        });

        this._connect(this._msg, 'destroy', () => {
            this.destroy();
        });

        // Assinar sinal Seeked do MPRIS para acompanhar saltos feitos direto no app
        const busName = this._getBusName();
        if (busName) {
            this._seekedSubId = Gio.DBus.session.signal_subscribe(
                busName,
                MPRIS_PLAYER_IFACE,
                'Seeked',
                MPRIS_PATH,
                null,
                Gio.DBusCallFlags.NONE,
                (_conn, _sender, _path, _iface, _signal, params) => {
                    if (this._destroyed || this._isDragging)
                        return;
                    try {
                        const [posUs] = params.deepUnpack();
                        this._positionUs = Number(posUs) || 0;
                        this._updateProgressUI();
                    } catch {
                        // ignorar payload inesperado
                    }
                }
            );
        }

        this._readMetadataFromProxy();
        if (this._isMenuOpen()) {
            this._fetchPositionAsync();
            this._syncTimer();
        }
    }

    onMenuOpenChanged(isOpen) {
        if (this._destroyed)
            return;

        if (isOpen) {
            this._readMetadataFromProxy();
            this._fetchPositionAsync();
            this._syncTimer();
        } else {
            this._stopTimer();
        }
    }

    _readMetadataFromProxy() {
        const meta = this._player?._playerProxy?.Metadata;
        if (!meta) {
            this._lengthUs = 0;
            this._trackId = null;
            this._updateProgressUI();
            return;
        }

        const rawLen = unpackVariant(meta['mpris:length']);
        const rawTrackId = unpackVariant(meta['mpris:trackid']);

        const newLength = Number(rawLen) || 0;
        const newTrackId = typeof rawTrackId === 'string' ? rawTrackId : null;

        if (newTrackId !== this._trackId) {
            this._trackId = newTrackId;
            this._positionUs = 0;
        }
        this._lengthUs = newLength;
        this._updateProgressUI();
    }

    _fetchPositionAsync() {
        const busName = this._getBusName();
        if (!busName || this._destroyed)
            return;

        Gio.DBus.session.call(
            busName,
            MPRIS_PATH,
            DBUS_PROPS_IFACE,
            'GetAll',
            new GLib.Variant('(s)', [MPRIS_PLAYER_IFACE]),
            new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE,
            1500,
            null,
            (conn, res) => {
                if (this._destroyed)
                    return;
                try {
                    const reply = conn.call_finish(res);
                    const [props] = reply.deepUnpack();

                    if ('Position' in props)
                        this._positionUs = Number(unpackVariant(props.Position)) || 0;
                    if ('CanSeek' in props)
                        this._canSeek = Boolean(unpackVariant(props.CanSeek));
                    if ('Rate' in props) {
                        const rate = Number(unpackVariant(props.Rate));
                        this._rate = Number.isFinite(rate) && rate > 0 ? rate : 1.0;
                    }
                    if ('Metadata' in props) {
                        const meta = unpackVariant(props.Metadata);
                        if (meta) {
                            if ('mpris:length' in meta)
                                this._lengthUs = Number(unpackVariant(meta['mpris:length'])) || 0;
                            if ('mpris:trackid' in meta) {
                                const tid = unpackVariant(meta['mpris:trackid']);
                                if (typeof tid === 'string')
                                    this._trackId = tid;
                            }
                        }
                    }

                    this._updateProgressUI();
                    this._syncTimer();
                } catch {
                    // player não suporta GetAll/Position ou fechou durante a chamada
                }
            }
        );
    }

    _seekToUs(targetUs) {
        const busName = this._getBusName();
        if (!busName || this._destroyed)
            return;

        const clampedUs = Math.max(0, Math.min(this._lengthUs, Math.round(targetUs)));
        const deltaUs = clampedUs - this._positionUs;
        this._positionUs = clampedUs;
        this._updateProgressUI();

        if (this._trackId && this._trackId.startsWith('/')) {
            Gio.DBus.session.call(
                busName,
                MPRIS_PATH,
                MPRIS_PLAYER_IFACE,
                'SetPosition',
                new GLib.Variant('(ox)', [this._trackId, clampedUs]),
                null,
                Gio.DBusCallFlags.NONE,
                1500,
                null,
                (conn, res) => {
                    try {
                        conn.call_finish(res);
                    } catch {
                        // fallback para Seek relativo se o player rejeitar SetPosition
                        this._seekRelativeUs(busName, deltaUs);
                    }
                }
            );
        } else {
            this._seekRelativeUs(busName, deltaUs);
        }
    }

    _seekRelativeUs(busName, deltaUs) {
        if (!busName || this._destroyed)
            return;

        Gio.DBus.session.call(
            busName,
            MPRIS_PATH,
            MPRIS_PLAYER_IFACE,
            'Seek',
            new GLib.Variant('(x)', [Math.round(deltaUs)]),
            null,
            Gio.DBusCallFlags.NONE,
            1500,
            null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch {
                    // player não suporta Seek
                }
            }
        );
    }

    _updateProgressUI() {
        if (this._destroyed || !this._progressRow)
            return;

        const hasLength = this._lengthUs > 0;
        this._progressRow.visible = hasLength;
        if (this._footer)
            this._footer.visible = hasLength;
        if (!hasLength)
            return;

        const clampedPos = Math.max(0, Math.min(this._lengthUs, this._positionUs));
        this._durationLabel.text = formatTime(this._lengthUs / 1_000_000);
        this._slider.reactive = this._canSeek;
        this._slider.can_focus = this._canSeek;

        if (!this._isDragging) {
            this._elapsedLabel.text = formatTime(clampedPos / 1_000_000);
            this._updatingSlider = true;
            try {
                this._slider.value = clampedPos / this._lengthUs;
            } finally {
                this._updatingSlider = false;
            }
        }
    }

    _syncTimer() {
        const shouldTick = !this._destroyed &&
            this._isMenuOpen() &&
            this._player?.status === 'Playing' &&
            this._lengthUs > 0;

        if (shouldTick) {
            if (!this._tickId) {
                this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                    if (this._destroyed || !this._isMenuOpen() || this._player?.status !== 'Playing') {
                        this._tickId = 0;
                        return GLib.SOURCE_REMOVE;
                    }
                    if (!this._isDragging && this._lengthUs > 0) {
                        this._positionUs = Math.min(
                            this._lengthUs,
                            this._positionUs + Math.round(1_000_000 * this._rate)
                        );
                        this._updateProgressUI();
                    }
                    return GLib.SOURCE_CONTINUE;
                });
            }
        } else {
            this._stopTimer();
        }
    }

    _stopTimer() {
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this._stopTimer();

        if (this._seekedSubId) {
            try {
                Gio.DBus.session.signal_unsubscribe(this._seekedSubId);
            } catch {
                // ignorar
            }
            this._seekedSubId = 0;
        }

        for (const {obj, id} of this._signals) {
            try {
                obj.disconnect(id);
            } catch {
                // ator já destruído
            }
        }
        this._signals = [];

        // Devolver _mediaControls ao hbox original do MediaMessage
        const mediaControls = this._msg?._mediaControls;
        if (mediaControls) {
            try {
                mediaControls.remove_style_class_name('qsu-media-controls');
                mediaControls.x_expand = false;
                mediaControls.x_align = Clutter.ActorAlign.FILL;
                mediaControls.y_align = Clutter.ActorAlign.FILL;

                const curParent = mediaControls.get_parent();
                if (curParent)
                    curParent.remove_child(mediaControls);

                if (this._origControlsParent && this._origControlsParent.get_parent() !== null) {
                    const count = this._origControlsParent.get_n_children();
                    if (this._origControlsIndex >= 0 && this._origControlsIndex <= count)
                        this._origControlsParent.insert_child_at_index(mediaControls, this._origControlsIndex);
                    else
                        this._origControlsParent.add_child(mediaControls);
                }
            } catch {
                // ignorar se o MediaMessage já foi destruído
            }
        }

        if (this._footer) {
            try {
                this._footer.destroy();
            } catch {
                // ignorar
            }
            this._footer = null;
        }

        try {
            this._msg?.remove_style_class_name('qsu-media-message');
        } catch {
            // ignorar
        }
    }
}
