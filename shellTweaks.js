import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as OverviewControls from 'resource:///org/gnome/shell/ui/overviewControls.js';

const BANNER_POSITIONS = {
    'top-left': {x: Clutter.ActorAlign.START, y: Clutter.ActorAlign.START, bottom: false},
    'top-center': {x: Clutter.ActorAlign.CENTER, y: Clutter.ActorAlign.START, bottom: false},
    'top-right': {x: Clutter.ActorAlign.END, y: Clutter.ActorAlign.START, bottom: false},
    'bottom-left': {x: Clutter.ActorAlign.START, y: Clutter.ActorAlign.END, bottom: true},
    'bottom-center': {x: Clutter.ActorAlign.CENTER, y: Clutter.ActorAlign.END, bottom: true},
    'bottom-right': {x: Clutter.ActorAlign.END, y: Clutter.ActorAlign.END, bottom: true},
};

const OSD_POSITIONS = {
    'top-left': {x: Clutter.ActorAlign.START, y: Clutter.ActorAlign.START, custom: true},
    'top-center': {x: Clutter.ActorAlign.CENTER, y: Clutter.ActorAlign.START, custom: true},
    'top-right': {x: Clutter.ActorAlign.END, y: Clutter.ActorAlign.START, custom: true},
    'center': {x: Clutter.ActorAlign.CENTER, y: Clutter.ActorAlign.CENTER, custom: true},
    'bottom-left': {x: Clutter.ActorAlign.START, y: Clutter.ActorAlign.END, custom: true},
    'bottom-center': {x: Clutter.ActorAlign.CENTER, y: Clutter.ActorAlign.END, custom: false},
    'bottom-right': {x: Clutter.ActorAlign.END, y: Clutter.ActorAlign.END, custom: true},
};

/**
 * Gerencia ajustes leves do GNOME Shell (clima, eventos, atenção de janela,
 * status de inicialização, posição/largura do banner de notificação e posição do OSD).
 * Todas as alterações são aplicadas em tempo real e revertidas completamente em destroy().
 */
export class ShellTweaks {
    constructor(settings) {
        this._settings = settings;
        this._destroyed = false;

        this._settingsSignalIds = [];
        this._signals = [];
        this._idleIds = new Set();

        // Startup status
        this._origHasOverview = null;
        this._startupSignalId = 0;

        // Window demands attention
        this._attentionMode = 'default';
        this._attentionSignalIds = [];

        // Banner position & width
        this._origBannerX = null;
        this._origBannerY = null;
        this._origHideNotification = null;
        this._bannerBinChildAddedId = 0;
        this._styledBanners = new Map();

        // OSD position
        this._osdStates = new Map();
        this._monitorsChangedId = 0;

        // DateMenu weather & events (por instância de dateMenu)
        this._dateMenuStates = new Map();

        this._applyAll();
        this._connectSettings();
    }

    _connectSettings() {
        const bind = (key, fn) => {
            const id = this._settings.connect(`changed::${key}`, () => {
                if (!this._destroyed)
                    fn();
            });
            this._settingsSignalIds.push(id);
        };

        bind('hide-weather', () => this.applyDateMenuTweaks());
        bind('hide-events', () => this.applyDateMenuTweaks());
        bind('window-demands-attention', () => this._applyWindowAttention());
        bind('notification-banner-position', () => this._applyBannerPosition());
        bind('notification-banner-custom-width', () => this._applyBannerWidth());
        bind('notification-banner-width', () => this._applyBannerWidth());
        bind('osd-position', () => this._applyOsdPosition());
    }

    _applyAll() {
        this._applyStartupStatus();
        this._applyWindowAttention();
        this._applyBannerPosition();
        this._applyBannerWidth();
        this._applyOsdPosition();
        this.applyDateMenuTweaks();
    }

    // =========================================================================
    // 1. Status de Inicialização (Área de Trabalho vs Visão Geral)
    // =========================================================================
    _applyStartupStatus() {
        const status = this._settings.get_string('startup-status');
        const layoutManager = Main.layoutManager;
        const sessionMode = Main.sessionMode;

        if (!layoutManager?._startingUp || status !== 'desktop')
            return;

        if (this._origHasOverview === null)
            this._origHasOverview = sessionMode.hasOverview;

        sessionMode.hasOverview = false;
        layoutManager.startInOverview = false;

        try {
            const controls = Main.overview?._overview?.controls;
            if (controls?._stateAdjustment)
                controls._stateAdjustment.value = OverviewControls.ControlsState.HIDDEN;
        } catch {
            // ignorar se overview não estiver inicializado
        }

        if (!this._startupSignalId) {
            this._startupSignalId = layoutManager.connect('startup-complete', () => {
                if (this._origHasOverview !== null) {
                    sessionMode.hasOverview = this._origHasOverview;
                    this._origHasOverview = null;
                }
                if (this._startupSignalId) {
                    layoutManager.disconnect(this._startupSignalId);
                    this._startupSignalId = 0;
                }
            });
        }
    }

    // =========================================================================
    // 2. Desativar "A janela exige atenção"
    // =========================================================================
    _applyWindowAttention() {
        const mode = this._settings.get_string('window-demands-attention');
        if (mode === this._attentionMode)
            return;

        this._restoreWindowAttention();

        if (mode === 'default')
            return;

        const wah = Main.windowAttentionHandler;
        if (wah) {
            // No GNOME 51, WindowAttentionHandler usa global.display.connectObject(..., this)
            global.display.disconnectObject(wah);
        }

        if (mode === 'focus') {
            const onDemand = (_display, window) => {
                if (!window || window.has_focus() || window.is_skip_taskbar())
                    return;
                Main.activateWindow(window);
            };
            this._attentionSignalIds.push(
                global.display.connect('window-demands-attention', onDemand),
                global.display.connect('window-marked-urgent', onDemand)
            );
        }

        this._attentionMode = mode;
    }

    _restoreWindowAttention() {
        for (const id of this._attentionSignalIds) {
            try {
                global.display.disconnect(id);
            } catch {
                // ignorar
            }
        }
        this._attentionSignalIds = [];

        if (this._attentionMode !== 'default') {
            const wah = Main.windowAttentionHandler;
            if (wah && typeof wah._onWindowDemandsAttention === 'function') {
                global.display.connectObject(
                    'window-demands-attention', wah._onWindowDemandsAttention.bind(wah),
                    'window-marked-urgent', wah._onWindowDemandsAttention.bind(wah),
                    wah
                );
            }
            this._attentionMode = 'default';
        }
    }

    // =========================================================================
    // 3. Posição do Banner de Notificação
    // =========================================================================
    _applyBannerPosition() {
        const messageTray = Main.messageTray;
        const bannerBin = messageTray?._bannerBin;
        if (!bannerBin)
            return;

        if (this._origBannerX === null)
            this._origBannerX = messageTray.bannerAlignment;
        if (this._origBannerY === null)
            this._origBannerY = bannerBin.get_y_align();
        if (this._origHideNotification === null)
            this._origHideNotification = messageTray._hideNotification;

        const posKey = this._settings.get_string('notification-banner-position');
        const spec = BANNER_POSITIONS[posKey] ?? BANNER_POSITIONS['top-center'];

        messageTray.bannerAlignment = spec.x;
        bannerBin.set_y_align(spec.y);

        if (!spec.bottom) {
            messageTray._hideNotification = this._origHideNotification;
        } else {
            // Na parte inferior, evita o glitch do EASE_OUT_BACK subindo o banner para o topo
            const origHide = this._origHideNotification;
            messageTray._hideNotification = function (animate) {
                if (!animate) {
                    origHide.call(this, false);
                    return;
                }
                this._notificationFocusGrabber.ungrabFocus();
                this._banner?.disconnectObject(this);
                this._resetNotificationLeftTimeout();
                this._bannerBin.remove_all_transitions();

                this._notificationState = MessageTray.State.HIDING;
                this._bannerBin.ease({
                    opacity: 0,
                    duration: MessageTray.ANIMATION_TIME,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onComplete: () => {
                        this._notificationState = MessageTray.State.HIDDEN;
                        this._hideNotificationCompleted();
                        this._updateState();
                    },
                });
            };
        }
    }

    _restoreBannerPosition() {
        const messageTray = Main.messageTray;
        const bannerBin = messageTray?._bannerBin;
        if (!bannerBin)
            return;

        if (this._origBannerX !== null) {
            messageTray.bannerAlignment = this._origBannerX;
            this._origBannerX = null;
        }
        if (this._origBannerY !== null) {
            bannerBin.set_y_align(this._origBannerY);
            this._origBannerY = null;
        }
        if (this._origHideNotification !== null) {
            messageTray._hideNotification = this._origHideNotification;
            this._origHideNotification = null;
        }
    }

    // =========================================================================
    // 4. Largura do Banner de Notificação
    // =========================================================================
    _applyBannerWidth() {
        const bannerBin = Main.messageTray?._bannerBin;
        if (!bannerBin)
            return;

        const useCustom = this._settings.get_boolean('notification-banner-custom-width');
        const widthPx = this._settings.get_int('notification-banner-width');

        if (!this._bannerBinChildAddedId) {
            this._bannerBinChildAddedId = bannerBin.connect('child-added', (_bin, child) => {
                if (!this._destroyed)
                    this._styleBannerActor(child);
            });
        }

        // Aplicar ou restaurar em qualquer banner já presente no momento
        for (const child of bannerBin.get_children()) {
            if (useCustom)
                this._styleBannerActor(child, widthPx);
            else
                this._unstyleBannerActor(child);
        }
    }

    _styleBannerActor(actor, forcedWidth = null) {
        if (!actor)
            return;

        const useCustom = this._settings.get_boolean('notification-banner-custom-width');
        if (!useCustom) {
            this._unstyleBannerActor(actor);
            return;
        }

        const widthPx = forcedWidth ?? this._settings.get_int('notification-banner-width');
        if (!this._styledBanners.has(actor)) {
            this._styledBanners.set(actor, actor.style ?? null);
            actor.connect('destroy', () => {
                this._styledBanners.delete(actor);
            });
        }

        actor.style = `width: ${widthPx}px; max-width: ${widthPx}px;`;
    }

    _unstyleBannerActor(actor) {
        if (!actor || !this._styledBanners.has(actor))
            return;

        const origStyle = this._styledBanners.get(actor);
        this._styledBanners.delete(actor);
        try {
            actor.style = origStyle;
        } catch {
            // ator já destruído
        }
    }

    _restoreBannerWidth() {
        const bannerBin = Main.messageTray?._bannerBin;
        if (this._bannerBinChildAddedId && bannerBin) {
            try {
                bannerBin.disconnect(this._bannerBinChildAddedId);
            } catch {
                // ignorar
            }
            this._bannerBinChildAddedId = 0;
        }

        for (const [actor, origStyle] of this._styledBanners.entries()) {
            try {
                actor.style = origStyle;
            } catch {
                // ignorar
            }
        }
        this._styledBanners.clear();
    }

    // =========================================================================
    // 5. Posição do OSD (volume, brilho, etc.)
    // =========================================================================
    _applyOsdPosition() {
        const osdMgr = Main.osdWindowManager;
        if (!osdMgr?._osdWindows)
            return;

        if (!this._monitorsChangedId) {
            this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
                const idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._idleIds.delete(idleId);
                    if (!this._destroyed)
                        this._applyOsdPosition();
                    return GLib.SOURCE_REMOVE;
                });
                this._idleIds.add(idleId);
            });
        }

        const posKey = this._settings.get_string('osd-position');
        const spec = OSD_POSITIONS[posKey] ?? OSD_POSITIONS['bottom-center'];

        for (const osd of osdMgr._osdWindows) {
            if (!osd)
                continue;

            if (!this._osdStates.has(osd)) {
                const constraint = osd.get_constraints().find(c => 'work_area' in c) ?? null;
                this._osdStates.set(osd, {
                    xAlign: osd.x_align,
                    yAlign: osd.y_align,
                    hboxStyle: osd._hbox?.style ?? null,
                    constraint,
                    origWorkArea: constraint ? constraint.work_area : false,
                });
            }

            const state = this._osdStates.get(osd);
            osd.x_align = spec.x;
            osd.y_align = spec.y;

            if (state.constraint)
                state.constraint.work_area = spec.custom ? true : state.origWorkArea;

            if (osd._hbox) {
                if (spec.custom)
                    osd._hbox.style = 'margin: 24px;';
                else
                    osd._hbox.style = state.hboxStyle;
            }
        }
    }

    _restoreOsdPosition() {
        if (this._monitorsChangedId) {
            try {
                Main.layoutManager.disconnect(this._monitorsChangedId);
            } catch {
                // ignorar
            }
            this._monitorsChangedId = 0;
        }

        for (const [osd, state] of this._osdStates.entries()) {
            try {
                osd.x_align = state.xAlign;
                osd.y_align = state.yAlign;
                if (state.constraint)
                    state.constraint.work_area = state.origWorkArea;
                if (osd._hbox)
                    osd._hbox.style = state.hboxStyle;
            } catch {
                // ator já destruído
            }
        }
        this._osdStates.clear();
    }

    // =========================================================================
    // 6. Clima e Eventos do Calendário
    // =========================================================================
    _getAllDateMenus() {
        const menus = new Set();
        if (Main.panel?.statusArea?.dateMenu)
            menus.add(Main.panel.statusArea.dateMenu);

        if (global.dashToPanel?.panels?.length) {
            for (const dtpPanel of global.dashToPanel.panels) {
                const p = dtpPanel?.panel ?? dtpPanel;
                if (p?.statusArea?.dateMenu)
                    menus.add(p.statusArea.dateMenu);
            }
        }
        return [...menus];
    }

    applyDateMenuTweaks() {
        if (this._destroyed)
            return;

        const hideWeather = this._settings.get_boolean('hide-weather');
        const hideEvents = this._settings.get_boolean('hide-events');

        for (const dm of this._getAllDateMenus()) {
            if (!this._dateMenuStates.has(dm)) {
                this._dateMenuStates.set(dm, {
                    origGetEventSource: dm._getEventSource,
                    origWeatherSync: dm._weatherItem?._sync ?? null,
                    origEventsSync: dm._eventsItem?._sync ?? null,
                    eventsHidden: false,
                    weatherHidden: false,
                });
            }

            const state = this._dateMenuStates.get(dm);

            // Clima
            if (dm._weatherItem) {
                if (hideWeather && !state.weatherHidden) {
                    dm._weatherItem._sync = () => {
                        dm._weatherItem.visible = false;
                    };
                    dm._weatherItem.visible = false;
                    state.weatherHidden = true;
                } else if (!hideWeather && state.weatherHidden) {
                    if (state.origWeatherSync) {
                        dm._weatherItem._sync = state.origWeatherSync;
                        dm._weatherItem._sync();
                    }
                    state.weatherHidden = false;
                }
            }

            // Eventos (desliga também o DBusEventSource para não consultar calendário nem marcar bolinhas)
            if (hideEvents && !state.eventsHidden) {
                dm._getEventSource = () => new Calendar.EmptyEventSource();
                dm._sessionUpdated();
                if (dm._eventsItem) {
                    dm._eventsItem._sync = () => {
                        dm._eventsItem.visible = false;
                    };
                    dm._eventsItem.visible = false;
                }
                state.eventsHidden = true;
            } else if (!hideEvents && state.eventsHidden) {
                dm._getEventSource = state.origGetEventSource;
                if (dm._eventsItem && state.origEventsSync) {
                    dm._eventsItem._sync = state.origEventsSync;
                    dm._eventsItem._sync();
                }
                dm._sessionUpdated();
                state.eventsHidden = false;
            }
        }
    }

    _restoreDateMenuTweaks() {
        for (const [dm, state] of this._dateMenuStates.entries()) {
            try {
                if (state.weatherHidden && dm._weatherItem && state.origWeatherSync) {
                    dm._weatherItem._sync = state.origWeatherSync;
                    dm._weatherItem._sync();
                }
                if (state.eventsHidden) {
                    dm._getEventSource = state.origGetEventSource;
                    if (dm._eventsItem && state.origEventsSync) {
                        dm._eventsItem._sync = state.origEventsSync;
                        dm._eventsItem._sync();
                    }
                    dm._sessionUpdated();
                }
            } catch {
                // ignorar se dateMenu já foi destruído
            }
        }
        this._dateMenuStates.clear();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        for (const idleId of this._idleIds)
            GLib.source_remove(idleId);
        this._idleIds.clear();

        for (const id of this._settingsSignalIds) {
            try {
                this._settings.disconnect(id);
            } catch {
                // ignorar
            }
        }
        this._settingsSignalIds = [];

        if (this._startupSignalId) {
            try {
                Main.layoutManager.disconnect(this._startupSignalId);
            } catch {
                // ignorar
            }
            this._startupSignalId = 0;
        }
        if (this._origHasOverview !== null) {
            Main.sessionMode.hasOverview = this._origHasOverview;
            this._origHasOverview = null;
        }

        this._restoreWindowAttention();
        this._restoreBannerWidth();
        this._restoreBannerPosition();
        this._restoreOsdPosition();
        this._restoreDateMenuTweaks();
    }
}
