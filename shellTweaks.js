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

// Mapeamento de chaves GSettings para os indicadores internos de QuickSettings no GNOME 51
// (Wi-Fi e Bluetooth ficam intencionalmente de fora para permanecerem sempre visíveis)
const HIDEABLE_TOGGLES = [
    {key: 'hide-toggle-power-profiles', prop: '_powerProfiles'},
    {key: 'hide-toggle-night-light', prop: '_nightLight'},
    {key: 'hide-toggle-dark-mode', prop: '_darkMode'},
    {key: 'hide-toggle-do-not-disturb', prop: '_doNotDisturb'},
    {key: 'hide-toggle-airplane-mode', prop: '_rfkill'},
    {key: 'hide-toggle-backlight', prop: '_backlight'},
    {key: 'hide-toggle-auto-rotate', prop: '_autoRotate'},
];

const PANEL_INDICATORS = [
    {key: 'hide-a11y-indicator', area: 'a11y'},
    {key: 'hide-keyboard-indicator', area: 'keyboard'},
];

/**
 * Gerencia ajustes do GNOME Shell (clima, eventos, atenção de janela,
 * status de inicialização, posição/largura do banner de notificação,
 * posição do OSD, ícones da barra e ocultação de toggles).
 * Todas as alterações são aplicadas em tempo real e revertidas em destroy().
 */
export class ShellTweaks {
    constructor(settings) {
        this._settings = settings;
        this._destroyed = false;

        this._settingsSignalIds = [];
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

        // DateMenu weather & events
        this._dateMenuStates = new Map();

        // Panel icon size (por painel)
        this._panelIconClass = new Map();

        // Panel indicators ocultados (a11y, keyboard)
        this._hiddenIndicators = new Map();

        // QuickSettings toggles ocultados + watchers para _setupIndicators async
        this._hiddenToggles = new Map();
        this._gridWatchers = new Map();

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

        bind('hide-weather', () => this.applyPanelTweaks());
        bind('hide-events', () => this.applyPanelTweaks());
        bind('window-demands-attention', () => this._applyWindowAttention());
        bind('notification-banner-position', () => this._applyBannerPosition());
        bind('notification-banner-custom-width', () => this._applyBannerWidth());
        bind('notification-banner-width', () => this._applyBannerWidth());
        bind('osd-position', () => this._applyOsdPosition());
        bind('panel-icon-custom-size', () => this._applyPanelIconSize());
        bind('panel-icon-size', () => this._applyPanelIconSize());

        for (const {key} of PANEL_INDICATORS)
            bind(key, () => this._applyPanelIndicators());

        for (const {key} of HIDEABLE_TOGGLES)
            bind(key, () => this._applyHiddenToggles());
    }

    _applyAll() {
        this._applyStartupStatus();
        this._applyWindowAttention();
        this._applyBannerPosition();
        this._applyBannerWidth();
        this._applyOsdPosition();
        this.applyPanelTweaks();
    }

    applyPanelTweaks() {
        if (this._destroyed)
            return;
        this._applyDateMenuTweaks();
        this._applyPanelIconSize();
        this._applyPanelIndicators();
        this._applyHiddenToggles();
    }

    _getAllPanels() {
        const panels = new Set();
        if (Main.panel)
            panels.add(Main.panel);

        if (global.dashToPanel?.panels?.length) {
            for (const dtpPanel of global.dashToPanel.panels) {
                const p = dtpPanel?.panel ?? dtpPanel;
                if (p)
                    panels.add(p);
            }
        }
        return [...panels];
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
        if (wah)
            global.display.disconnectObject(wah);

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
            const destroyId = actor.connect('destroy', () => {
                this._styledBanners.delete(actor);
            });
            this._styledBanners.set(actor, {
                origStyle: actor.style ?? null,
                destroyId,
            });
        }

        actor.style = `width: ${widthPx}px; max-width: ${widthPx}px;`;
    }

    _unstyleBannerActor(actor) {
        if (!actor || !this._styledBanners.has(actor))
            return;

        const {origStyle, destroyId} = this._styledBanners.get(actor);
        this._styledBanners.delete(actor);
        try {
            if (destroyId)
                actor.disconnect(destroyId);
            actor.style = origStyle;
        } catch {
            // actor already destroyed
        }
    }

    _restoreBannerWidth() {
        const bannerBin = Main.messageTray?._bannerBin;
        if (this._bannerBinChildAddedId && bannerBin) {
            try {
                bannerBin.disconnect(this._bannerBinChildAddedId);
            } catch {
                // ignore
            }
            this._bannerBinChildAddedId = 0;
        }

        for (const [actor, {origStyle, destroyId}] of this._styledBanners.entries()) {
            try {
                if (destroyId)
                    actor.disconnect(destroyId);
                actor.style = origStyle;
            } catch {
                // ignore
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
    // 6. Tamanho dos ícones da barra superior
    // =========================================================================
    _applyPanelIconSize() {
        const useCustom = this._settings.get_boolean('panel-icon-custom-size');
        const size = Math.max(10, Math.min(24, this._settings.get_int('panel-icon-size')));
        const nextClass = useCustom ? `qsu-panel-icon-size-${size}` : null;

        for (const panel of this._getAllPanels()) {
            const prevClass = this._panelIconClass.get(panel) ?? null;
            if (prevClass === nextClass)
                continue;

            try {
                if (prevClass)
                    panel.remove_style_class_name(prevClass);
                if (nextClass) {
                    panel.add_style_class_name(nextClass);
                    this._panelIconClass.set(panel, nextClass);
                } else {
                    this._panelIconClass.delete(panel);
                }
            } catch {
                this._panelIconClass.delete(panel);
            }
        }
    }

    _restorePanelIconSize() {
        for (const [panel, cls] of this._panelIconClass.entries()) {
            try {
                panel.remove_style_class_name(cls);
            } catch {
                // painel já destruído
            }
        }
        this._panelIconClass.clear();
    }

    // =========================================================================
    // 7. Ocultar ícones da barra (Acessibilidade e Layout de Teclado en/pt)
    // =========================================================================
    _applyPanelIndicators() {
        for (const panel of this._getAllPanels()) {
            for (const {key, area} of PANEL_INDICATORS) {
                const indicator = panel?.statusArea?.[area];
                const container = indicator?.container;
                if (!container)
                    continue;

                const shouldHide = this._settings.get_boolean(key);
                const existing = this._hiddenIndicators.get(container);

                if (shouldHide && !existing) {
                    const origVisible = container.visible;
                    const signalId = container.connect('notify::visible', () => {
                        if (!this._destroyed && this._hiddenIndicators.has(container) && container.visible)
                            container.hide();
                    });
                    this._hiddenIndicators.set(container, {origVisible, signalId, indicator});
                    container.hide();
                } else if (!shouldHide && existing) {
                    this._restoreSingleIndicator(container, existing);
                }
            }
        }
    }

    _restoreSingleIndicator(container, state) {
        this._hiddenIndicators.delete(container);
        try {
            if (state.signalId)
                container.disconnect(state.signalId);
            container.visible = state.origVisible;
            if (typeof state.indicator?._sync === 'function')
                state.indicator._sync();
        } catch {
            // ator já destruído
        }
    }

    _restorePanelIndicators() {
        for (const [container, state] of [...this._hiddenIndicators.entries()])
            this._restoreSingleIndicator(container, state);
        this._hiddenIndicators.clear();
    }

    // =========================================================================
    // 8. Ocultar toggles das Configurações Rápidas (exceto Wi-Fi e Bluetooth)
    // =========================================================================
    _applyHiddenToggles() {
        for (const panel of this._getAllPanels()) {
            const qs = panel?.statusArea?.quickSettings;
            if (!qs)
                continue;

            // Garantir reaplicação quando QuickSettings._setupIndicators() terminar de popular o grid
            const grid = qs.menu?._grid;
            if (grid && !this._gridWatchers.has(grid)) {
                const id = grid.connect('child-added', () => {
                    if (this._destroyed)
                        return;
                    const idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                        this._idleIds.delete(idleId);
                        if (!this._destroyed)
                            this._syncQuickSettingsToggles(qs);
                        return GLib.SOURCE_REMOVE;
                    });
                    this._idleIds.add(idleId);
                });
                this._gridWatchers.set(grid, id);
            }

            this._syncQuickSettingsToggles(qs);
        }
    }

    _syncQuickSettingsToggles(qs) {
        for (const {key, prop} of HIDEABLE_TOGGLES) {
            const indicator = qs?.[prop];
            const items = indicator?.quickSettingsItems;
            if (!items?.length)
                continue;

            const shouldHide = this._settings.get_boolean(key);
            for (const item of items) {
                if (!item)
                    continue;

                const existing = this._hiddenToggles.get(item);
                if (shouldHide && !existing) {
                    const origVisible = item.visible;
                    const signalId = item.connect('notify::visible', () => {
                        if (!this._destroyed && this._hiddenToggles.has(item) && item.visible)
                            item.hide();
                    });
                    this._hiddenToggles.set(item, {origVisible, signalId});
                    item.hide();
                } else if (!shouldHide && existing) {
                    this._restoreSingleToggle(item, existing);
                }
            }
        }
    }

    _restoreSingleToggle(item, state) {
        this._hiddenToggles.delete(item);
        try {
            if (state.signalId)
                item.disconnect(state.signalId);
            item.visible = state.origVisible;
        } catch {
            // ator já destruído
        }
    }

    _restoreHiddenToggles() {
        for (const [grid, id] of this._gridWatchers.entries()) {
            try {
                grid.disconnect(id);
            } catch {
                // ignorar
            }
        }
        this._gridWatchers.clear();

        for (const [item, state] of [...this._hiddenToggles.entries()])
            this._restoreSingleToggle(item, state);
        this._hiddenToggles.clear();
    }

    // =========================================================================
    // 9. Clima e Eventos do Calendário
    // =========================================================================
    _applyDateMenuTweaks() {
        const hideWeather = this._settings.get_boolean('hide-weather');
        const hideEvents = this._settings.get_boolean('hide-events');

        const seen = new Set();
        for (const panel of this._getAllPanels()) {
            const dm = panel?.statusArea?.dateMenu;
            if (!dm || seen.has(dm))
                continue;
            seen.add(dm);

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
                if (dm._eventsItem) {
                    if (state.origEventsSync) {
                        dm._eventsItem._sync = state.origEventsSync;
                        dm._eventsItem._sync();
                    }
                    dm._eventsItem.visible = true;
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
                    if (dm._eventsItem) {
                        if (state.origEventsSync) {
                            dm._eventsItem._sync = state.origEventsSync;
                            dm._eventsItem._sync();
                        }
                        dm._eventsItem.visible = true;
                    }
                    dm._sessionUpdated();
                }
            } catch {
                // ignorar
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
        this._restorePanelIconSize();
        this._restorePanelIndicators();
        this._restoreHiddenToggles();
        this._restoreDateMenuTweaks();
    }
}
