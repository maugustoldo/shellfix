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

function bindBoolComboRow(settings, key, row) {
    const syncFromSettings = () => {
        const idx = settings.get_boolean(key) ? 0 : 1;
        if (row.selected !== idx)
            row.selected = idx;
    };

    syncFromSettings();

    row.connect('notify::selected', () => {
        settings.set_boolean(key, row.selected === 0);
    });
    settings.connect(`changed::${key}`, syncFromSettings);
}

function addSwitchRow(group, settings, key, title, subtitle) {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(row);
    return row;
}

function sendTestNotification() {
    Gio.DBus.session.call(
        'org.freedesktop.Notifications',
        '/org/freedesktop/Notifications',
        'org.freedesktop.Notifications',
        'Notify',
        new GLib.Variant('(susssasa{sv}i)', [
            'ShellFix',
            0,
            'preferences-system-notifications-symbolic',
            'Aviso de teste do ShellFix',
            'É assim que suas notificações vão aparecer com a posição e a largura escolhidas.',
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

export default class ShellFixPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_title('ShellFix');
        window.set_default_size(640, 680);

        // =====================================================================
        // Aba 1: Menu Rápido
        // =====================================================================
        const menuPage = new Adw.PreferencesPage({
            title: 'Menu Rápido',
            icon_name: 'view-grid-symbolic',
        });
        window.add(menuPage);

        const togglesGroup = new Adw.PreferencesGroup({
            title: 'Botões do topo (Wi-Fi, Bluetooth, Energia…)',
            description: 'Ajuste o tamanho dos botões rápidos e esconda os que você não usa no dia a dia.',
        });
        menuPage.add(togglesGroup);

        const compactRow = new Adw.ComboRow({
            title: 'Estilo dos botões rápidos',
            subtitle: 'O modo compacto mostra só o ícone e deixa o menu mais curto',
            model: Gtk.StringList.new([
                'Compactos — só o ícone (4 por linha)',
                'Completos — ícone, nome e status (2 por linha)',
            ]),
        });
        bindBoolComboRow(settings, 'compact-toggles', compactRow);
        togglesGroup.add(compactRow);

        const hideTogglesExpander = new Adw.ExpanderRow({
            title: 'Escolher quais botões ocultar',
            subtitle: 'Wi-Fi e Bluetooth ficam sempre visíveis; os demais podem ser escondidos',
            expanded: false,
        });
        togglesGroup.add(hideTogglesExpander);

        const hideableToggleItems = [
            ['hide-toggle-power-profiles', 'Ocultar Modo de energia', 'Botão de perfil de desempenho, equilibrado ou economia'],
            ['hide-toggle-night-light', 'Ocultar Luz noturna', 'Botão do filtro de luz azul para a noite'],
            ['hide-toggle-dark-mode', 'Ocultar Estilo escuro', 'Botão para alternar entre tema claro e escuro'],
            ['hide-toggle-do-not-disturb', 'Ocultar Não perturbe', 'Botão para silenciar notificações'],
            ['hide-toggle-airplane-mode', 'Ocultar Modo avião', 'Botão que desliga todas as conexões sem fio'],
            ['hide-toggle-backlight', 'Ocultar Luz do teclado', 'Controle de iluminação das teclas (quando o aparelho suporta)'],
            ['hide-toggle-auto-rotate', 'Ocultar Rotação automática', 'Bloqueio de rotação de tela (útil apenas em tablets e 2-em-1)'],
        ];
        for (const [key, title, subtitle] of hideableToggleItems) {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            hideTogglesExpander.add_row(row);
        }

        const calendarGroup = new Adw.PreferencesGroup({
            title: 'Calendário e Notificações no menu',
            description: 'Controle como o calendário e a lista de notificações aparecem logo abaixo dos botões.',
        });
        menuPage.add(calendarGroup);

        const calendarRow = new Adw.ComboRow({
            title: 'Como o calendário deve abrir',
            subtitle: 'Mesmo recolhido, basta clicar na data para abrir ou fechar o mês',
            model: Gtk.StringList.new([
                'Recolhido — mostra apenas a data de hoje',
                'Aberto — mostra a grade do mês inteiro',
            ]),
        });
        bindBoolComboRow(settings, 'calendar-collapsed-by-default', calendarRow);
        calendarGroup.add(calendarRow);

        const orderRow = new Adw.ComboRow({
            title: 'Ordem das seções no menu',
            subtitle: 'Escolha o que fica logo abaixo dos botões rápidos',
            model: Gtk.StringList.new([
                'Calendário em cima, Notificações embaixo',
                'Notificações em cima, Calendário embaixo',
            ]),
        });
        bindEnumComboRow(settings, 'section-order', orderRow, [
            'calendar-first',
            'notifications-first',
        ]);
        calendarGroup.add(orderRow);

        addSwitchRow(
            calendarGroup,
            settings,
            'hide-weather',
            'Ocultar previsão do tempo',
            'Desativa o bloco de clima que originalmente fica no menu do relógio'
        );

        addSwitchRow(
            calendarGroup,
            settings,
            'hide-events',
            'Desativar eventos do calendário',
            'Remove compromissos e os pontinhos de eventos nos dias do mês'
        );

        // =====================================================================
        // Aba 2: Barra Superior
        // =====================================================================
        const barPage = new Adw.PreferencesPage({
            title: 'Barra Superior',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(barPage);

        const barIconsGroup = new Adw.PreferencesGroup({
            title: 'Tamanho dos ícones da barra',
            description: 'Altera o tamanho dos ícones de status na barra superior (Wi-Fi, som, bateria e indicadores).',
        });
        barPage.add(barIconsGroup);

        addSwitchRow(
            barIconsGroup,
            settings,
            'panel-icon-custom-size',
            'Usar tamanho personalizado',
            'Desligue para voltar ao tamanho padrão do GNOME (16 px)'
        );

        const iconSizeSpin = new Adw.SpinRow({
            title: 'Tamanho dos ícones (em pixels)',
            subtitle: '14 px deixa a barra mais discreta; 16 px é o padrão do sistema',
            adjustment: new Gtk.Adjustment({
                lower: 10,
                upper: 24,
                step_increment: 1,
                page_increment: 2,
            }),
        });
        settings.bind('panel-icon-size', iconSizeSpin, 'value', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('panel-icon-custom-size', iconSizeSpin, 'sensitive', Gio.SettingsBindFlags.GET);
        barIconsGroup.add(iconSizeSpin);

        const barCleanGroup = new Adw.PreferencesGroup({
            title: 'Limpeza de ícones da barra',
            description: 'Remova indicadores extras da barra superior que você não precisa ver o tempo todo.',
        });
        barPage.add(barCleanGroup);

        addSwitchRow(
            barCleanGroup,
            settings,
            'hide-keyboard-indicator',
            'Ocultar idioma do teclado (en / pt)',
            'Remove a sigla de layout do teclado da barra superior'
        );

        addSwitchRow(
            barCleanGroup,
            settings,
            'hide-a11y-indicator',
            'Ocultar ícone de acessibilidade',
            'Remove o ícone de acessibilidade da barra superior quando algum recurso estiver ativo'
        );

        // =====================================================================
        // Aba 3: Notificações e Sistema
        // =====================================================================
        const systemPage = new Adw.PreferencesPage({
            title: 'Notificações e Sistema',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(systemPage);

        const bannerGroup = new Adw.PreferencesGroup({
            title: 'Avisos de notificação na tela',
            description: 'Escolha onde os popups de notificação aparecem e deixe a largura mais compacta.',
        });
        systemPage.add(bannerGroup);

        const bannerPosRow = new Adw.ComboRow({
            title: 'Onde os avisos aparecem',
            subtitle: 'Canto da tela usado quando chega uma nova notificação',
            model: Gtk.StringList.new([
                'Em cima — à esquerda',
                'Em cima — no centro (padrão do GNOME)',
                'Em cima — à direita',
                'Embaixo — à esquerda',
                'Embaixo — no centro',
                'Embaixo — à direita',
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

        addSwitchRow(
            bannerGroup,
            settings,
            'notification-banner-custom-width',
            'Usar largura personalizada',
            'O padrão do GNOME é bem largo; ative para deixar os avisos mais estreitos'
        );

        const widthSpinRow = new Adw.SpinRow({
            title: 'Largura do aviso (em pixels)',
            subtitle: 'Entre 320 e 360 px costuma ficar bem equilibrado',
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
            title: 'Ver como fica agora',
            subtitle: 'Envia uma notificação de exemplo na posição e largura configuradas acima',
        });
        const testBtn = new Gtk.Button({
            label: 'Testar aviso',
            valign: Gtk.Align.CENTER,
        });
        testBtn.add_css_class('suggested-action');
        testBtn.connect('clicked', () => sendTestNotification());
        testRow.add_suffix(testBtn);
        testRow.activatable_widget = testBtn;
        bannerGroup.add(testRow);

        const osdGroup = new Adw.PreferencesGroup({
            title: 'Indicador de volume e brilho na tela (OSD)',
            description: 'Controla onde aparece a barrinha flutuante quando você muda o volume ou o brilho.',
        });
        systemPage.add(osdGroup);

        const osdPosRow = new Adw.ComboRow({
            title: 'Onde o indicador aparece',
            model: Gtk.StringList.new([
                'Em cima — à esquerda',
                'Em cima — no centro',
                'Em cima — à direita',
                'No centro da tela',
                'Embaixo — à esquerda',
                'Embaixo — no centro (padrão do GNOME)',
                'Embaixo — à direita',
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

        const sessionGroup = new Adw.PreferencesGroup({
            title: 'Sessão e comportamento das janelas',
            description: 'Ajustes de entrada na sessão e foco automático de aplicativos.',
        });
        systemPage.add(sessionGroup);

        const startupRow = new Adw.ComboRow({
            title: 'Tela inicial ao entrar no sistema',
            subtitle: 'Define o que aparece logo após o login (passa a valer no próximo login)',
            model: Gtk.StringList.new([
                'Área de Trabalho limpa',
                'Visão Geral / Atividades (padrão do GNOME)',
            ]),
        });
        bindEnumComboRow(settings, 'startup-status', startupRow, [
            'desktop',
            'overview',
        ]);
        sessionGroup.add(startupRow);

        const attentionRow = new Adw.ComboRow({
            title: 'Quando um app avisa “A janela está pronta”',
            subtitle: 'Substitui o aviso incômodo quando uma janela abre em segundo plano',
            model: Gtk.StringList.new([
                'Abrir a janela direto (sem mostrar o aviso)',
                'Apenas esconder o aviso (sem trocar de janela)',
                'Manter o aviso padrão do GNOME',
            ]),
        });
        bindEnumComboRow(settings, 'window-demands-attention', attentionRow, [
            'focus',
            'ignore',
            'default',
        ]);
        sessionGroup.add(attentionRow);
    }
}
