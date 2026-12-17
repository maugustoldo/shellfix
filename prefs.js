import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SECTION_ORDER_VALUES = ['calendar-first', 'notifications-first'];

export default class QuickSettingsUnifiedPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Aparência e Layout',
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(page);

        // Grupo 1: Configurações Rápidas (Toggles)
        const togglesGroup = new Adw.PreferencesGroup({
            title: 'Botões das Configurações Rápidas',
            description: 'Escolha como os toggles (Wi-Fi, Bluetooth, Energia, etc.) são exibidos no topo do menu.',
        });
        page.add(togglesGroup);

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

        // Grupo 2: Calendário e Notificações
        const sectionsGroup = new Adw.PreferencesGroup({
            title: 'Calendário e Notificações',
            description: 'Configure o comportamento padrão do calendário e a ordem dos blocos abaixo dos toggles.',
        });
        page.add(sectionsGroup);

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
        const syncOrderSelection = () => {
            const current = settings.get_string('section-order');
            const idx = Math.max(0, SECTION_ORDER_VALUES.indexOf(current));
            if (orderRow.selected !== idx)
                orderRow.selected = idx;
        };
        syncOrderSelection();
        orderRow.connect('notify::selected', () => {
            const val = SECTION_ORDER_VALUES[orderRow.selected] ?? SECTION_ORDER_VALUES[0];
            if (settings.get_string('section-order') !== val)
                settings.set_string('section-order', val);
        });
        settings.connect('changed::section-order', syncOrderSelection);
        sectionsGroup.add(orderRow);
    }
}
