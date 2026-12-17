import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function bindEnumComboRow(settings, key, row, values) {
    const syncFromSettings = () => {
        const current = settings.get_string(key);
        const idx = Math.max(0, values.indexOf(current));
        if (row.selected !== idx)
            row.selected = idx;
    };

    syncFromSettings();

    row.connect('notify::selected', () => {
        const val = values[row.selected] ?? values[0];
        if (settings.get_string(key) !== val)
            settings.set_string(key, val);
    });
    settings.connect(`changed::${key}`, syncFromSettings);
}

function sendTestNotification() {
    Gio.DBus.session.call(
        'org.freedesktop.Notifications',
        '/org/freedesktop/Notifications',
        'org.freedesktop.Notifications',
        'Notify',
        new GLib.Variant('(susssasa{sv}i)', [
            'Quick Settings Unified',
            0,
            'preferences-system-notifications-symbolic',
            'Banner de teste',
            'Pré-visualização da posição e largura configuradas para as notificações.',
            [],
            {},
            4000,
        ]),
        null,
        Gio.DBusCallFlags.NONE,
        -1,
        null,
        (conn, res) => {
            try {
                conn.call_finish(res);
            } catch {
                // ignorar erro se serviço de notificação não responder
            }
        }
    );
}

export default class QuickSettingsUnifiedPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(620, 640);

        // =====================================================================
        // Página 1: Menu Unificado
        // =====================================================================
        const menuPage = new Adw.PreferencesPage({
            title: 'Menu Unificado',
            icon_name: 'view-grid-symbolic',
        });
        window.add(menuPage);

        const togglesGroup = new Adw.PreferencesGroup({
            title: 'Configurações Rápidas',
            description: 'Formato dos toggles (Wi-Fi, Bluetooth, Energia, etc.) no topo do menu.',
        });
        menuPage.add(togglesGroup);

        const compactRow = new Adw.ComboRow({
            title: 'Tamanho dos toggles',
            subtitle: 'Menores exibem apenas o ícone em 4 colunas; normais mantêm título e descrição em 2 colunas',
            model: Gtk.StringList.new([
                'Menores (apenas ícone)',
                'Normais (ícone, título e descrição)',
            ]),
        });
        compactRow.selected = settings.get_boolean('compact-toggles') ? 0 : 1;
        compactRow.connect('notify::selected', () => {
            settings.set_boolean('compact-toggles', compactRow.selected === 0);
        });
        settings.connect('changed::compact-toggles', () => {
            const idx = settings.get_boolean('compact-toggles') ? 0 : 1;
            if (compactRow.selected !== idx)
                compactRow.selected = idx;
        });
        togglesGroup.add(compactRow);

        const sectionsGroup = new Adw.PreferencesGroup({
            title: 'Calendário e Notificações',
            description: 'Comportamento padrão, ordem dos blocos e recursos opcionais do calendário.',
        });
        menuPage.add(sectionsGroup);

        const calendarRow = new Adw.ComboRow({
            title: 'Estado inicial do calendário',
            subtitle: 'Ao clicar na data, você sempre pode expandir ou recolher o mês manualmente',
            model: Gtk.StringList.new([
                'Colapsado por padrão',
                'Aberto por padrão',
            ]),
        });
        calendarRow.selected = settings.get_boolean('calendar-collapsed-by-default') ? 0 : 1;
        calendarRow.connect('notify::selected', () => {
            settings.set_boolean('calendar-collapsed-by-default', calendarRow.selected === 0);
        });
        settings.connect('changed::calendar-collapsed-by-default', () => {
            const idx = settings.get_boolean('calendar-collapsed-by-default') ? 0 : 1;
            if (calendarRow.selected !== idx)
                calendarRow.selected = idx;
        });
        sectionsGroup.add(calendarRow);

        const orderRow = new Adw.ComboRow({
            title: 'Ordem dos elementos',
            subtitle: 'Define qual seção aparece primeiro logo abaixo dos toggles',
            model: Gtk.StringList.new([
                'Calendário primeiro, depois Notificações',
                'Notificações primeiro, depois Calendário',
            ]),
        });
        bindEnumComboRow(settings, 'section-order', orderRow, [
            'calendar-first',
            'notifications-first',
        ]);
        sectionsGroup.add(orderRow);

        const hideWeatherRow = new Adw.SwitchRow({
            title: 'Desativar clima',
            subtitle: 'Oculta a seção de previsão do tempo do menu de data',
        });
        settings.bind('hide-weather', hideWeatherRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        sectionsGroup.add(hideWeatherRow);

        const hideEventsRow = new Adw.SwitchRow({
            title: 'Desativar eventos',
            subtitle: 'Desliga a consulta de eventos e remove os marcadores de eventos no calendário',
        });
        settings.bind('hide-events', hideEventsRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        sectionsGroup.add(hideEventsRow);

        // =====================================================================
        // Página 2: Sistema e Notificações
        // =====================================================================
        const systemPage = new Adw.PreferencesPage({
            title: 'Sistema e Notificações',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(systemPage);

        const sessionGroup = new Adw.PreferencesGroup({
            title: 'Sessão e Janelas',
            description: 'Comportamento ao iniciar a sessão e notificações de foco de janelas.',
        });
        systemPage.add(sessionGroup);

        const startupRow = new Adw.ComboRow({
            title: 'Status de inicialização',
            subtitle: 'Define se o GNOME inicia na Área de Trabalho ou na Visão Geral (vale no próximo login)',
            model: Gtk.StringList.new([
                'Área de Trabalho',
                'Visão Geral (padrão do GNOME)',
            ]),
        });
        bindEnumComboRow(settings, 'startup-status', startupRow, [
            'desktop',
            'overview',
        ]);
        sessionGroup.add(startupRow);

        const attentionRow = new Adw.ComboRow({
            title: '“A janela exige atenção”',
            subtitle: 'Substitui ou remove a notificação “A janela está pronta”',
            model: Gtk.StringList.new([
                'Desativar e focar a janela automaticamente',
                'Apenas desativar a notificação',
                'Padrão do GNOME (mostrar notificação)',
            ]),
        });
        bindEnumComboRow(settings, 'window-demands-attention', attentionRow, [
            'focus',
            'ignore',
            'default',
        ]);
        sessionGroup.add(attentionRow);

        const bannerGroup = new Adw.PreferencesGroup({
            title: 'Banner de Notificação',
            description: 'Posição na tela e largura dos popups de notificação.',
        });
        systemPage.add(bannerGroup);

        const bannerPosRow = new Adw.ComboRow({
            title: 'Posição do banner',
            model: Gtk.StringList.new([
                'Topo — Esquerda',
                'Topo — Centro (padrão)',
                'Topo — Direita',
                'Base — Esquerda',
                'Base — Centro',
                'Base — Direita',
            ]),
        });
        bindEnumComboRow(settings, 'notification-banner-position', bannerPosRow, [
            'top-left',
            'top-center',
            'top-right',
            'bottom-left',
            'bottom-center',
            'bottom-right',
        ]);
        bannerGroup.add(bannerPosRow);

        const customWidthRow = new Adw.SwitchRow({
            title: 'Largura personalizada do banner',
            subtitle: 'Desligue para usar a largura padrão do GNOME (34em)',
        });
        settings.bind(
            'notification-banner-custom-width',
            customWidthRow,
            'active',
            Gio.SettingsBindFlags.DEFAULT
        );
        bannerGroup.add(customWidthRow);

        const widthSpinRow = new Adw.SpinRow({
            title: 'Largura do banner (px)',
            subtitle: 'Sugestão: entre 320 e 380 px para um visual compacto',
            adjustment: new Gtk.Adjustment({
                lower: 240,
                upper: 600,
                step_increment: 10,
                page_increment: 40,
            }),
        });
        settings.bind('notification-banner-width', widthSpinRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        settings.bind(
            'notification-banner-custom-width',
            widthSpinRow,
            'sensitive',
            Gio.SettingsBindFlags.GET
        );
        bannerGroup.add(widthSpinRow);

        const testRow = new Adw.ActionRow({
            title: 'Pré-visualizar banner',
            subtitle: 'Dispara uma notificação rápida para testar a posição e a largura atuais',
        });
        const testBtn = new Gtk.Button({
            label: 'Testar',
            valign: Gtk.Align.CENTER,
        });
        testBtn.add_css_class('suggested-action');
        testBtn.connect('clicked', () => sendTestNotification());
        testRow.add_suffix(testBtn);
        testRow.activatable_widget = testBtn;
        bannerGroup.add(testRow);

        const osdGroup = new Adw.PreferencesGroup({
            title: 'Indicador na Tela (OSD)',
            description: 'Posição dos avisos de volume, brilho e teclas de mídia.',
        });
        systemPage.add(osdGroup);

        const osdPosRow = new Adw.ComboRow({
            title: 'Posição do OSD',
            model: Gtk.StringList.new([
                'Topo — Esquerda',
                'Topo — Centro',
                'Topo — Direita',
                'Centro',
                'Base — Esquerda',
                'Base — Centro (padrão)',
                'Base — Direita',
            ]),
        });
        bindEnumComboRow(settings, 'osd-position', osdPosRow, [
            'top-left',
            'top-center',
            'top-right',
            'center',
            'bottom-left',
            'bottom-center',
            'bottom-right',
        ]);
        osdGroup.add(osdPosRow);
    }
}
