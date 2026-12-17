import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {MediaMessageEnhancer} from './mediaEnhancer.js';
import {ShellTweaks} from './shellTweaks.js';

const COMPACT_COLUMNS = 4;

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
    constructor(panel, extensionPath, settings) {
        this._panel = panel;
        this._extensionPath = extensionPath;
        this._settings = settings;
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
        this._calendarSection = null;
        this._middleSeparator = null;
        this._notificationsSection = null;
        this._origDateMenuVisible = true;
        this._origMsgScrollPolicy = null;

        // Estado original dos toggles compactos e grid
        this._compactModeActive = false;
        this._origNColumns = 2;
        this._origColSpans = new Map();
        this._compactToggles = new Map();
        this._origAddItem = null;
        this._origInsertItemBefore = null;

        // Estado original do calendário expandido + colapsável
        this._origCalXExpand = false;
        this._origCalHomogeneous = false;
        this._origCalVisible = true;
        this._origDateReactive = true;
        this._origDateCanFocus = true;
        this._origDayLabelAlign = Clutter.ActorAlign.START;
        this._origDateLabelAlign = Clutter.ActorAlign.FILL;
        this._calendarCollapsedByDefault = settings.get_boolean('calendar-collapsed-by-default');
        this._calendarExpanded = !this._calendarCollapsedByDefault;
        this._calendarChevron = null;

        // Estado original do botão limpar
        this._origClearState = null;

        // Aprimoradores das notificações de mídia (MPRIS progresso + controles)
        this._mediaEnhancers = new Map();
        this._mediaIdleIds = new Set();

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

        // 3. Toggles compactos ou normais conforme preferência
        this.applyCompactToggles(this._settings.get_boolean('compact-toggles'));

        // 4. Envolver menu.box em um St.ScrollView para rolagem única e suave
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

        // 5. Criar container unificado com largura igual ao grid das Configurações Rápidas
        this._unifiedContainer = new WidthMatchedBox(menu._grid, {
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'qsu-unified-container',
            x_expand: true,
        });

        // Separador discreto entre toggles e a primeira seção
        this._unifiedContainer.add_child(new St.Widget({
            style_class: 'qsu-separator',
            x_expand: true,
        }));

        // Seção do calendário (cabeçalho clicável com data + grade colapsável)
        this._calendarSection = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'qsu-calendar-section',
            x_expand: true,
        });

        if (dm._date) {
            const headerBtn = new St.Button({
                style_class: 'qsu-calendar-header-button',
                can_focus: true,
                x_expand: true,
            });
            const headerBox = new St.BoxLayout({
                style_class: 'qsu-calendar-header-box',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            headerBtn.set_child(headerBox);

            this._origDateReactive = dm._date.reactive;
            this._origDateCanFocus = dm._date.can_focus;
            dm._date.reactive = false;
            dm._date.can_focus = false;
            dm._date.x_expand = true;

            if (dm._date._dayLabel) {
                this._origDayLabelAlign = dm._date._dayLabel.x_align;
                dm._date._dayLabel.x_align = Clutter.ActorAlign.CENTER;
            }
            if (dm._date._dateLabel) {
                this._origDateLabelAlign = dm._date._dateLabel.x_align;
                dm._date._dateLabel.x_align = Clutter.ActorAlign.CENTER;
            }

            this._calendarChevron = new St.Icon({
                icon_name: 'pan-down-symbolic',
                style_class: 'qsu-calendar-chevron',
                y_align: Clutter.ActorAlign.CENTER,
            });

            // Espaçador simétrico à esquerda para centralizar a data no meio exato do menu
            const chevronPad = new St.Widget();
            chevronPad.add_constraint(new Clutter.BindConstraint({
                source: this._calendarChevron,
                coordinate: Clutter.BindCoordinate.SIZE,
            }));
            headerBox.add_child(chevronPad);

            this._reparent(dm._date, headerBox);
            headerBox.add_child(this._calendarChevron);

            this._connect(headerBtn, 'clicked', () => {
                this._setCalendarExpanded(!this._calendarExpanded);
            });

            this._calendarSection.add_child(headerBtn);
        }

        if (dm._calendar) {
            this._reparent(dm._calendar, this._calendarSection);
            this._setupExpandedCalendar(dm._calendar);
            this._origCalVisible = dm._calendar.visible;
            this._setCalendarExpanded(!this._calendarCollapsedByDefault);
        }

        // Separador discreto entre as duas seções
        this._middleSeparator = new St.Widget({
            style_class: 'qsu-separator',
            x_expand: true,
        });

        // Seção de notificações (inclui controles de mídia aprimorados com barra de progresso)
        this._notificationsSection = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'qsu-notifications-section',
            x_expand: true,
        });

        if (dm._messageList) {
            this._reparent(dm._messageList, this._notificationsSection);
            dm._messageList.setCaptureContainer(menu.actor);

            // Desativar scroll interno aninhado para que o menu inteiro role de forma única
            if (dm._messageList._scrollView) {
                this._origMsgScrollPolicy = dm._messageList._scrollView.vscrollbar_policy;
                dm._messageList._scrollView.vscrollbar_policy = St.PolicyType.NEVER;
            }

            // Botão limpar: só visível com notificações + ícone de vassoura compacto
            this._setupClearButton(dm._messageList);

            // Aprimorar notificações de mídia com barra de progresso + controles dedicados
            this._setupMediaEnhancers(dm._messageList);
        }

        // Aplicar ordem escolhida (calendário primeiro ou notificações primeiro)
        this.applySectionOrder(this._settings.get_string('section-order'));

        menu.box.add_child(this._unifiedContainer);
        menu.box.add_style_class_name('qsu-quick-settings');

        // 6. Sincronizar estado ao abrir/fechar o menu
        this._connect(menu, 'open-state-changed', (_m, isOpen) => {
            for (const enhancer of this._mediaEnhancers.values())
                enhancer.onMenuOpenChanged(isOpen);

            if (!isOpen)
                return;

            // Respeitar preferência de estado inicial do calendário e atualizar data para hoje
            this._setCalendarExpanded(!this._calendarCollapsedByDefault);
            const now = new Date();
            dm._calendar?.setDate(now);
            dm._date?.setDate(now);

            this._syncClearButtonVisibility();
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

    applyCompactToggles(enabled) {
        if (this._destroyed)
            return;

        const menu = this._quickSettings?.menu;
        if (!menu?._grid)
            return;

        if (enabled && !this._compactModeActive)
            this._setupCompactToggles(menu);
        else if (!enabled && this._compactModeActive)
            this._restoreCompactToggles(menu);
    }

    setCalendarCollapsedByDefault(collapsed) {
        if (this._destroyed)
            return;

        this._calendarCollapsedByDefault = collapsed;
        this._setCalendarExpanded(!collapsed);
    }

    applySectionOrder(order) {
        if (this._destroyed || !this._unifiedContainer ||
            !this._calendarSection || !this._middleSeparator || !this._notificationsSection)
            return;

        for (const actor of [this._calendarSection, this._middleSeparator, this._notificationsSection]) {
            if (actor.get_parent() === this._unifiedContainer)
                this._unifiedContainer.remove_child(actor);
        }

        if (order === 'notifications-first') {
            this._unifiedContainer.add_child(this._notificationsSection);
            this._unifiedContainer.add_child(this._middleSeparator);
            this._unifiedContainer.add_child(this._calendarSection);
        } else {
            this._unifiedContainer.add_child(this._calendarSection);
            this._unifiedContainer.add_child(this._middleSeparator);
            this._unifiedContainer.add_child(this._notificationsSection);
        }
    }

    _setCalendarExpanded(expanded) {
        this._calendarExpanded = expanded;
        const dm = this._dateMenu;

        if (dm?._calendar) {
            dm._calendar.visible = expanded;
            if (expanded)
                dm._calendar.setDate(new Date());
        }

        if (this._calendarChevron) {
            this._calendarChevron.icon_name = expanded
                ? 'pan-up-symbolic'
                : 'pan-down-symbolic';
        }
    }

    _setupMediaEnhancers(messageList) {
        const messageView = messageList?._messageView;
        if (!messageView)
            return;

        // Aprimorar players já presentes
        if (messageView._playerToMessage) {
            for (const mediaMsg of messageView._playerToMessage.values())
                this._attachMediaEnhancer(mediaMsg);
        }

        // Acompanhar novos players adicionados/removidos dinamicamente
        const mediaSource = messageView._mediaSource;
        if (mediaSource) {
            this._connect(mediaSource, 'player-added', (_src, player) => {
                if (this._destroyed)
                    return;
                const idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._mediaIdleIds.delete(idleId);
                    if (this._destroyed)
                        return GLib.SOURCE_REMOVE;
                    const mediaMsg = messageView._playerToMessage?.get(player);
                    if (mediaMsg)
                        this._attachMediaEnhancer(mediaMsg);
                    return GLib.SOURCE_REMOVE;
                });
                this._mediaIdleIds.add(idleId);
            });

            this._connect(mediaSource, 'player-removed', (_src, player) => {
                for (const [mediaMsg, enhancer] of this._mediaEnhancers.entries()) {
                    if (mediaMsg._player === player) {
                        enhancer.destroy();
                        this._mediaEnhancers.delete(mediaMsg);
                    }
                }
            });
        }
    }

    _attachMediaEnhancer(mediaMsg) {
        if (!mediaMsg || this._mediaEnhancers.has(mediaMsg))
            return;

        const enhancer = new MediaMessageEnhancer(
            mediaMsg,
            () => Boolean(this._quickSettings?.menu?.isOpen)
        );
        this._mediaEnhancers.set(mediaMsg, enhancer);
    }

    _destroyMediaEnhancers() {
        for (const idleId of this._mediaIdleIds)
            GLib.source_remove(idleId);
        this._mediaIdleIds.clear();

        for (const enhancer of this._mediaEnhancers.values())
            enhancer.destroy();
        this._mediaEnhancers.clear();
    }

    _setupCompactToggles(menu) {
        const grid = menu._grid;
        const layout = grid.layout_manager;

        this._origNColumns = layout.n_columns;
        layout.n_columns = COMPACT_COLUMNS;
        grid.add_style_class_name('qsu-compact-grid');

        for (const child of grid.get_children())
            this._adaptGridItem(grid, child);

        layout.layout_changed();

        // Interceptar novos itens adicionados dinamicamente (ex.: sliders de brilho/microfone ou extensões)
        this._origAddItem = menu.addItem;
        this._origInsertItemBefore = menu.insertItemBefore;

        menu.addItem = (item, colSpan = 1) => {
            const mappedSpan = colSpan >= this._origNColumns ? COMPACT_COLUMNS : colSpan;
            this._origAddItem.call(menu, item, mappedSpan);
            this._origColSpans.set(item, colSpan);
            this._compactToggleItem(item);
        };

        menu.insertItemBefore = (item, sibling, colSpan = 1) => {
            const mappedSpan = colSpan >= this._origNColumns ? COMPACT_COLUMNS : colSpan;
            this._origInsertItemBefore.call(menu, item, sibling, mappedSpan);
            this._origColSpans.set(item, colSpan);
            this._compactToggleItem(item);
        };

        this._compactModeActive = true;
    }

    _adaptGridItem(grid, child) {
        const layout = grid.layout_manager;
        const meta = layout.get_child_meta(grid, child);
        if (meta) {
            const origSpan = meta.column_span;
            this._origColSpans.set(child, origSpan);
            if (origSpan >= this._origNColumns)
                layout.child_set_property(grid, child, 'column-span', COMPACT_COLUMNS);
        }
        this._compactToggleItem(child);
    }

    _compactToggleItem(item) {
        if (!item || this._compactToggles.has(item))
            return;

        let toggle = null;
        if (item instanceof QuickSettings.QuickToggle)
            toggle = item;
        else if (item instanceof QuickSettings.QuickMenuToggle)
            toggle = item._box?.get_first_child() ?? null;

        if (!toggle || !toggle._title || !toggle._icon)
            return;

        const titleBox = toggle._title.get_parent();
        if (!titleBox)
            return;

        const saved = {
            toggle,
            titleBox,
            titleBoxVisible: titleBox.visible,
            iconXExpand: toggle._icon.x_expand,
            iconXAlign: toggle._icon.x_align,
        };

        titleBox.hide();
        toggle._icon.x_expand = true;
        toggle._icon.x_align = Clutter.ActorAlign.CENTER;
        item.add_style_class_name('qsu-compact-toggle');

        this._compactToggles.set(item, saved);
    }

    _restoreCompactToggles(menu) {
        if (!this._compactModeActive || !menu?._grid)
            return;

        if (this._origAddItem) {
            menu.addItem = this._origAddItem;
            this._origAddItem = null;
        }
        if (this._origInsertItemBefore) {
            menu.insertItemBefore = this._origInsertItemBefore;
            this._origInsertItemBefore = null;
        }

        const grid = menu._grid;
        const layout = grid.layout_manager;

        try {
            grid.remove_style_class_name('qsu-compact-grid');
        } catch {
            // ignorar
        }

        for (const [item, saved] of this._compactToggles.entries()) {
            try {
                item.remove_style_class_name('qsu-compact-toggle');
                saved.titleBox.visible = saved.titleBoxVisible;
                saved.toggle._icon.x_expand = saved.iconXExpand;
                saved.toggle._icon.x_align = saved.iconXAlign;
            } catch {
                // ator já destruído
            }
        }
        this._compactToggles.clear();

        if (layout) {
            try {
                layout.n_columns = this._origNColumns;
                for (const [child, origSpan] of this._origColSpans.entries()) {
                    if (child.get_parent() === grid)
                        layout.child_set_property(grid, child, 'column-span', origSpan);
                }
                layout.layout_changed();
            } catch {
                // ignorar
            }
        }
        this._origColSpans.clear();
        this._compactModeActive = false;
    }

    _setupExpandedCalendar(calendar) {
        this._origCalXExpand = calendar.x_expand;
        calendar.x_expand = true;

        const layout = calendar.layout_manager;
        if (layout) {
            this._origCalHomogeneous = layout.column_homogeneous;
            layout.column_homogeneous = true;
        }

        for (const child of calendar.get_children())
            this._expandCalendarChild(child);

        this._connect(calendar, 'child-added', (_cal, child) => {
            if (!this._destroyed)
                this._expandCalendarChild(child);
        });
    }

    _expandCalendarChild(child) {
        if (!child)
            return;

        if (child.has_style_class_name?.('calendar-month-header')) {
            child.x_expand = true;
            child.x_align = Clutter.ActorAlign.FILL;
        } else {
            child.x_expand = true;
            child.x_align = Clutter.ActorAlign.CENTER;
        }
    }

    _restoreExpandedCalendar(calendar) {
        if (!calendar)
            return;

        try {
            calendar.x_expand = this._origCalXExpand;
            calendar.visible = this._origCalVisible;
            if (calendar.layout_manager)
                calendar.layout_manager.column_homogeneous = this._origCalHomogeneous;
        } catch {
            // ignorar
        }
    }

    _setupClearButton(messageList) {
        const clearBtn = messageList._clearButton;
        const controlsBox = clearBtn?.get_parent();
        const listBox = controlsBox?.get_parent();
        const messageView = messageList._messageView;
        if (!clearBtn || !controlsBox)
            return;

        const broomPath = `${this._extensionPath}/icons/broom-symbolic.svg`;
        const broomGicon = Gio.icon_new_for_string(broomPath);

        const origControlsIndex = listBox
            ? listBox.get_children().indexOf(controlsBox)
            : -1;

        this._origClearState = {
            clearBtn,
            controlsBox,
            listBox,
            origControlsIndex,
            label: clearBtn.label,
            xExpand: clearBtn.x_expand,
            xAlign: clearBtn.x_align,
            controlsXAlign: controlsBox.x_align,
            controlsVisible: controlsBox.visible,
            headerLabel: null,
        };

        // Mover controles para o topo da seção de notificações (acima dos cards)
        if (listBox)
            listBox.set_child_below_sibling(controlsBox, null);

        // Rótulo discreto "Notificações" à esquerda, equilibrando com a vassoura à direita
        const headerLabel = new St.Label({
            text: 'Notificações',
            style_class: 'qsu-notifications-header-label',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        controlsBox.insert_child_at_index(headerLabel, 0);
        this._origClearState.headerLabel = headerLabel;

        const broomIcon = new St.Icon({
            gicon: broomGicon,
            style_class: 'qsu-clear-icon',
        });

        clearBtn.label = '';
        clearBtn.set_child(broomIcon);
        clearBtn.x_expand = false;
        clearBtn.x_align = Clutter.ActorAlign.END;
        clearBtn.y_align = Clutter.ActorAlign.CENTER;
        clearBtn.add_style_class_name('qsu-clear-button');

        controlsBox.x_expand = true;
        controlsBox.x_align = Clutter.ActorAlign.FILL;
        controlsBox.add_style_class_name('qsu-notifications-header');

        // Sincronizar visibilidade: só aparece quando há notificações limpáveis
        if (messageView) {
            this._connect(messageView, 'notify::empty', () => this._syncClearButtonVisibility());
            this._connect(messageView, 'notify::can-clear', () => this._syncClearButtonVisibility());
        }
        if (messageList._placeholder) {
            this._connect(messageList._placeholder, 'notify::visible',
                () => this._syncClearButtonVisibility());
        }
        this._connect(clearBtn, 'notify::visible', () => {
            if (!this._destroyed)
                this._syncClearButtonVisibility();
        });

        this._syncClearButtonVisibility();
    }

    _syncClearButtonVisibility() {
        const state = this._origClearState;
        const messageView = this._dateMenu?._messageList?._messageView;
        if (!state || !messageView)
            return;

        const show = !messageView.empty && messageView.can_clear;
        if (state.clearBtn.visible !== show)
            state.clearBtn.visible = show;
        if (state.controlsBox.visible !== show)
            state.controlsBox.visible = show;
    }

    _restoreClearButton() {
        const state = this._origClearState;
        if (!state)
            return;

        try {
            state.headerLabel?.destroy();
            state.controlsBox.remove_style_class_name('qsu-notifications-header');
            state.controlsBox.x_align = state.controlsXAlign;
            if (state.listBox && state.controlsBox.get_parent() === state.listBox) {
                state.listBox.remove_child(state.controlsBox);
                const count = state.listBox.get_n_children();
                if (state.origControlsIndex >= 0 && state.origControlsIndex <= count)
                    state.listBox.insert_child_at_index(state.controlsBox, state.origControlsIndex);
                else
                    state.listBox.add_child(state.controlsBox);
            }
            state.clearBtn.remove_style_class_name('qsu-clear-button');
            state.clearBtn.set_child(null);
            state.clearBtn.label = state.label;
            state.clearBtn.x_expand = state.xExpand;
            state.clearBtn.x_align = state.xAlign;
            state.controlsBox.visible = state.controlsVisible;
        } catch {
            // ignorar
        }
        this._origClearState = null;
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

        // 3. Restaurar aprimoradores de mídia, toggles compactos, botão limpar e calendário
        this._destroyMediaEnhancers();
        this._restoreCompactToggles(menu);
        this._restoreClearButton();
        this._restoreExpandedCalendar(dm?._calendar);

        if (dm?._date) {
            try {
                dm._date.reactive = this._origDateReactive;
                dm._date.can_focus = this._origDateCanFocus;
                if (dm._date._dayLabel)
                    dm._date._dayLabel.x_align = this._origDayLabelAlign;
                if (dm._date._dateLabel)
                    dm._date._dateLabel.x_align = this._origDateLabelAlign;
            } catch {
                // ignorar
            }
        }

        // 4. Restaurar MessageList (capture container e scroll policy)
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

        // 5. Devolver todos os widgets movidos aos seus pais originais (na ordem salva)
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

        // 6. Remover container unificado e restaurar menu.box direto no _boxPointer.bin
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

        // 7. Restaurar visibilidade original do DateMenu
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
        this._settings = this.getSettings();
        this._settingsSignalIds = [];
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
        this._shellTweaks = new ShellTweaks(this._settings);
        this._watchDashToPanel();

        // Aplicar alterações de preferências em tempo real
        this._settingsSignalIds.push(
            this._settings.connect('changed::compact-toggles', () => {
                const enabled = this._settings.get_boolean('compact-toggles');
                for (const merger of this._mergers)
                    merger.applyCompactToggles(enabled);
            }),
            this._settings.connect('changed::calendar-collapsed-by-default', () => {
                const collapsed = this._settings.get_boolean('calendar-collapsed-by-default');
                for (const merger of this._mergers)
                    merger.setCalendarCollapsedByDefault(collapsed);
            }),
            this._settings.connect('changed::section-order', () => {
                const order = this._settings.get_string('section-order');
                for (const merger of this._mergers)
                    merger.applySectionOrder(order);
            })
        );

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
            this._shellTweaks?.applyPanelTweaks();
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
            this._mergers.push(new PanelMerger(panel, this.path, this._settings));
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

        if (this._settings && this._settingsSignalIds) {
            for (const id of this._settingsSignalIds)
                this._settings.disconnect(id);
            this._settingsSignalIds = [];
        }

        this._shellTweaks?.destroy();
        this._shellTweaks = null;

        this._clearMergers();
        this._settings = null;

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
