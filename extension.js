import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * St.BoxLayout que acompanha exatamente a largura preferida do grid das
 * Configurações Rápidas, impedindo que o calendário ou notificações longas
 * alarguem o menu.
 */
const WidthMatchedBox = GObject.registerClass(
class WidthMatchedBox extends St.BoxLayout {
    constructor(referenceActor, params) {
        super(params);
        this._refActor = referenceActor;
    }

    vfunc_get_preferred_width(_forHeight) {
        if (this._refActor && this._refActor.get_stage()) {
            const [minW, natW] = this._refActor.get_preferred_width(-1);
            return [Math.min(minW, natW), Math.max(minW, natW)];
        }
        return super.vfunc_get_preferred_width(_forHeight);
    }
});

/**
 * Gerencia a unificação de um único painel (painel principal do GNOME ou
 * painéis criados pelo Dash to Panel em múltiplos monitores).
 */
class PanelMerger {
    constructor(panel) {
        this._panel = panel;
        this._quickSettings = panel?.statusArea?.quickSettings ?? null;
        this._dateMenu = panel?.statusArea?.dateMenu ?? null;

        this._destroyed = false;
        this._applied = false;

        this._movedWidgets = [];
        this._clockBox = null;
        this._clockLabel = null;
        this._notifDot = null;
        this._clockBinding = null;
        this._dotVisibleBinding = null;
        this._dotIconBinding = null;

        this._scrollView = null;
        this._unifiedContainer = null;
        this._origDateMenuVisible = true;
        this._origMsgScrollPolicy = null;

        this._signals = [];
        this._reorderingClock = false;

        if (!this._quickSettings || !this._dateMenu)
            return;

        this._apply();
    }

    _connect(obj, signal, handler) {
        if (!obj)
            return;
        const id = obj.connect(signal, handler);
        this._signals.push({obj, id});
    }

    _apply() {
        const qs = this._quickSettings;
        const dm = this._dateMenu;
        const menu = qs.menu;

        if (!menu || !menu._grid || !menu._boxPointer || !menu.box)
            return;

        // 1. Adicionar relógio + indicador de notificações à direita de tudo no QuickSettings
        this._setupClockIndicator(qs, dm);

        // 2. Ocultar o botão original do DateMenu sem destruí-lo (compatível com Dash to Panel)
        this._origDateMenuVisible = dm.container.visible;
        dm.container.hide();
        this._connect(dm.container, 'notify::visible', () => {
            if (!this._destroyed && dm.container.visible)
                dm.container.hide();
        });

        // 3. Envolver menu.box em um St.ScrollView para rolagem única e suave
        this._scrollView = new St.ScrollView({
            style_class: 'qsu-scrollview vfade',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
        });

        menu._boxPointer.bin.set_child(null);
        this._scrollView.set_child(menu.box);
        menu._boxPointer.bin.set_child(this._scrollView);

        // Manter o overlay de submenus (Wi-Fi, Bluetooth, etc.) sincronizado com o scroll
        if (this._scrollView.vadjustment) {
            this._connect(this._scrollView.vadjustment, 'notify::value', () => {
                if (menu._grid && menu._grid.get_stage())
                    menu._grid.notify('y');
            });
        }

        // 4. Criar container unificado com largura igual ao grid das Configurações Rápidas
        this._unifiedContainer = new WidthMatchedBox(menu._grid, {
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'qsu-unified-container',
            x_expand: true,
        });

        // Separador entre toggles e calendário
        this._unifiedContainer.add_child(new St.Widget({
            style_class: 'qsu-separator',
            x_expand: true,
        }));

        // Seção do calendário (TodayButton + grade do calendário)
        const calendarSection = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'qsu-calendar-section',
            x_expand: true,
        });
        this._unifiedContainer.add_child(calendarSection);

        if (dm._date)
            this._reparent(dm._date, calendarSection);

        if (dm._calendar)
            this._reparent(dm._calendar, calendarSection);

        // Separador entre calendário e notificações
        this._unifiedContainer.add_child(new St.Widget({
            style_class: 'qsu-separator',
            x_expand: true,
        }));

        // Seção de notificações (inclui controles de mídia nativos do MessageList)
        const notificationsSection = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'qsu-notifications-section',
            x_expand: true,
        });
        this._unifiedContainer.add_child(notificationsSection);

        if (dm._messageList) {
            this._reparent(dm._messageList, notificationsSection);
            dm._messageList.setCaptureContainer(menu.actor);

            // Desativar scroll interno aninhado para que o menu inteiro role de forma única
            if (dm._messageList._scrollView) {
                this._origMsgScrollPolicy = dm._messageList._scrollView.vscrollbar_policy;
                dm._messageList._scrollView.vscrollbar_policy = St.PolicyType.NEVER;
            }
        }

        menu.box.add_child(this._unifiedContainer);
        menu.box.add_style_class_name('qsu-quick-settings');

        // 5. Sincronizar data, altura máxima e posição de scroll ao abrir o menu
        this._connect(menu, 'open-state-changed', (_m, isOpen) => {
            if (!isOpen)
                return;

            const now = new Date();
            dm._calendar?.setDate(now);
            dm._date?.setDate(now);

            this._updateMaxHeight();

            if (this._scrollView?.vadjustment)
                this._scrollView.vadjustment.value = 0;

            menu._grid?.notify('x');
            menu._grid?.notify('y');
        });

        // Se o painel ou o botão de quickSettings for destruído (ex.: Dash to Panel recriando painéis)
        this._connect(qs, 'destroy', () => {
            this._destroyed = true;
        });

        this._applied = true;
    }

    _setupClockIndicator(qs, dm) {
        this._clockBox = new St.BoxLayout({
            style_class: 'qsu-clock-box',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._clockLabel = new St.Label({
            style_class: 'clock qsu-clock-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._clockLabel.clutter_text.y_align = Clutter.ActorAlign.CENTER;
        this._clockLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;

        if (dm._clock) {
            this._clockBinding = dm._clock.bind_property(
                'clock',
                this._clockLabel,
                'text',
                GObject.BindingFlags.SYNC_CREATE
            );
        }

        this._clockBox.add_child(this._clockLabel);

        this._notifDot = new St.Icon({
            style_class: 'qsu-notif-dot',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });

        if (dm._indicator) {
            this._dotIconBinding = dm._indicator.bind_property(
                'icon-name',
                this._notifDot,
                'icon-name',
                GObject.BindingFlags.SYNC_CREATE
            );
            this._dotVisibleBinding = dm._indicator.bind_property(
                'visible',
                this._notifDot,
                'visible',
                GObject.BindingFlags.SYNC_CREATE
            );
        }

        this._clockBox.add_child(this._notifDot);
        qs._indicators.add_child(this._clockBox);

        // Manter o relógio sempre como o último item (à direita da bateria)
        this._connect(qs._indicators, 'child-added', () => {
            if (this._destroyed || this._reorderingClock || !this._clockBox)
                return;
            const parent = this._clockBox.get_parent();
            if (parent === qs._indicators && qs._indicators.get_last_child() !== this._clockBox) {
                this._reorderingClock = true;
                try {
                    qs._indicators.set_child_above_sibling(this._clockBox, null);
                } finally {
                    this._reorderingClock = false;
                }
            }
        });
    }

    _reparent(widget, newParent) {
        const origParent = widget.get_parent();
        if (!origParent || origParent === newParent)
            return;

        const children = origParent.get_children();
        const origIndex = children.indexOf(widget);

        origParent.remove_child(widget);
        newParent.add_child(widget);

        this._movedWidgets.push({widget, origParent, origIndex});
    }

    _updateMaxHeight() {
        if (!this._scrollView)
            return;

        const monitorIndex = Main.layoutManager.findIndexForActor(this._quickSettings);
        const monitor = Main.layoutManager.monitors[monitorIndex] ?? Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        const workArea = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        const maxHeight = Math.max(320, workArea.height - 32);
        this._scrollView.style = `max-height: ${maxHeight}px;`;
    }

    destroy() {
        if (this._destroyed) {
            this._signals = [];
            return;
        }
        this._destroyed = true;

        // 1. Desconectar todos os sinais primeiro
        for (const {obj, id} of this._signals) {
            try {
                obj.disconnect(id);
            } catch {
                // ator já destruído
            }
        }
        this._signals = [];

        if (!this._applied)
            return;

        const qs = this._quickSettings;
        const dm = this._dateMenu;
        const menu = qs?.menu;

        // 2. Desfazer bindings e remover o relógio do bloco de indicadores
        this._clockBinding?.unbind();
        this._clockBinding = null;
        this._dotIconBinding?.unbind();
        this._dotIconBinding = null;
        this._dotVisibleBinding?.unbind();
        this._dotVisibleBinding = null;

        if (this._clockBox) {
            try {
                this._clockBox.destroy();
            } catch {
                // já destruído
            }
            this._clockBox = null;
        }

        // 3. Restaurar MessageList (capture container e scroll policy)
        if (dm?._messageList) {
            try {
                if (this._origMsgScrollPolicy !== null && dm._messageList._scrollView)
                    dm._messageList._scrollView.vscrollbar_policy = this._origMsgScrollPolicy;
                if (dm.menu?.actor)
                    dm._messageList.setCaptureContainer(dm.menu.actor);
            } catch {
                // ignorar se dateMenu já foi destruído
            }
        }

        // 4. Devolver todos os widgets movidos aos seus pais originais (na ordem salva)
        for (const {widget, origParent, origIndex} of this._movedWidgets) {
            try {
                const currentParent = widget.get_parent();
                if (currentParent)
                    currentParent.remove_child(widget);

                if (origParent && origParent.get_parent() !== null) {
                    const count = origParent.get_n_children();
                    if (origIndex >= 0 && origIndex <= count)
                        origParent.insert_child_at_index(widget, origIndex);
                    else
                        origParent.add_child(widget);
                }
            } catch {
                // ator original já foi destruído
            }
        }
        this._movedWidgets = [];

        // 5. Remover container unificado e restaurar menu.box direto no _boxPointer.bin
        if (menu?.box) {
            try {
                menu.box.remove_style_class_name('qsu-quick-settings');
            } catch {
                // ignorar
            }
        }

        if (this._unifiedContainer) {
            try {
                this._unifiedContainer.destroy();
            } catch {
                // ignorar
            }
            this._unifiedContainer = null;
        }

        if (this._scrollView && menu?._boxPointer && menu?.box) {
            try {
                this._scrollView.set_child(null);
                menu._boxPointer.bin.set_child(menu.box);
                this._scrollView.destroy();
            } catch {
                // ignorar
            }
            this._scrollView = null;
        }

        // 6. Restaurar visibilidade original do DateMenu
        if (dm?.container) {
            try {
                dm.container.visible = this._origDateMenuVisible;
            } catch {
                // ignorar
            }
        }

        this._applied = false;
    }
}

export default class QuickSettingsUnifiedExtension extends Extension {
    enable() {
        this._mergers = [];
        this._origToggleCalendar = null;
        this._origCloseCalendar = null;
        this._dtpSignalId = null;
        this._dtpIdleId = null;
        this._extStateSignalId = null;

        // Redirecionar Super+V / Super+M para abrir/fechar o menu unificado
        this._origToggleCalendar = Main.panel.toggleCalendar;
        this._origCloseCalendar = Main.panel.closeCalendar;

        Main.panel.toggleCalendar = () => {
            Main.panel.toggleQuickSettings();
        };
        Main.panel.closeCalendar = () => {
            Main.panel.closeQuickSettings();
        };

        this._setupPanels();
        this._watchDashToPanel();

        // Caso o Dash to Panel seja ativado/desativado depois desta extensão
        this._extStateSignalId = Main.extensionManager.connect(
            'extension-state-changed',
            (_mgr, ext) => {
                if (ext?.uuid === 'dash-to-panel@jderose9.github.com')
                    this._scheduleRebuild();
            }
        );
    }

    _watchDashToPanel() {
        if (this._dtpSignalId && global.dashToPanel) {
            try {
                global.dashToPanel.disconnect(this._dtpSignalId);
            } catch {
                // ignorar
            }
            this._dtpSignalId = null;
        }

        if (global.dashToPanel && typeof global.dashToPanel.connect === 'function') {
            this._dtpSignalId = global.dashToPanel.connect('panels-created', () => {
                this._scheduleRebuild();
            });
        }
    }

    _scheduleRebuild() {
        if (this._dtpIdleId) {
            GLib.source_remove(this._dtpIdleId);
            this._dtpIdleId = null;
        }
        this._dtpIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._dtpIdleId = null;
            this._watchDashToPanel();
            this._clearMergers();
            this._setupPanels();
            return GLib.SOURCE_REMOVE;
        });
    }

    _getPanels() {
        if (global.dashToPanel?.panels?.length) {
            const seen = new Set();
            const panels = [];
            for (const dtpPanel of global.dashToPanel.panels) {
                const p = dtpPanel?.panel ?? dtpPanel;
                if (p?.statusArea?.quickSettings && p?.statusArea?.dateMenu && !seen.has(p)) {
                    seen.add(p);
                    panels.push(p);
                }
            }
            if (panels.length > 0)
                return panels;
        }
        return [Main.panel];
    }

    _setupPanels() {
        const panels = this._getPanels();
        const usedDateMenus = new Set();

        for (const panel of panels) {
            const dm = panel?.statusArea?.dateMenu;
            if (!dm || usedDateMenus.has(dm))
                continue;
            usedDateMenus.add(dm);
            this._mergers.push(new PanelMerger(panel));
        }
    }

    _clearMergers() {
        for (const merger of this._mergers)
            merger.destroy();
        this._mergers = [];
    }

    disable() {
        if (this._dtpIdleId) {
            GLib.source_remove(this._dtpIdleId);
            this._dtpIdleId = null;
        }

        if (this._extStateSignalId) {
            Main.extensionManager.disconnect(this._extStateSignalId);
            this._extStateSignalId = null;
        }

        if (this._dtpSignalId && global.dashToPanel) {
            try {
                global.dashToPanel.disconnect(this._dtpSignalId);
            } catch {
                // ignorar
            }
            this._dtpSignalId = null;
        }

        this._clearMergers();

        if (this._origToggleCalendar) {
            Main.panel.toggleCalendar = this._origToggleCalendar;
            this._origToggleCalendar = null;
        }
        if (this._origCloseCalendar) {
            Main.panel.closeCalendar = this._origCloseCalendar;
            this._origCloseCalendar = null;
        }
    }
}
