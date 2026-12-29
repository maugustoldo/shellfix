import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function bindEnumComboRow(settings, signalIds, key, row, values) {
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
    signalIds.push(settings.connect(`changed::${key}`, syncFromSettings));
}

function bindBoolComboRow(settings, signalIds, key, row, trueIndex = 0) {
    const syncFromSettings = () => {
        const val = settings.get_boolean(key);
        const idx = val ? trueIndex : 1 - trueIndex;
        if (row.selected !== idx)
            row.selected = idx;
    };

    syncFromSettings();

    row.connect('notify::selected', () => {
        settings.set_boolean(key, row.selected === trueIndex);
    });
    signalIds.push(settings.connect(`changed::${key}`, syncFromSettings));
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
            _('ShellFix test notification'),
            _('This is how your notifications appear with the selected position and width.'),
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
                // ignore if notification daemon is unavailable
            }
        }
    );
}

export default class ShellFixPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const signalIds = [];

        // Keep settings alive for the lifetime of the preferences window and clean up on close
        window._settings = settings;
        window.connect('close-request', () => {
            for (const id of signalIds)
                settings.disconnect(id);
            signalIds.length = 0;
            window._settings = null;
            return false;
        });

        window.set_title('ShellFix');
        window.set_default_size(680, 680);

        // =====================================================================
        // Page 1: Quick Menu
        // =====================================================================
        const menuPage = new Adw.PreferencesPage({
            title: _('Quick Menu'),
            icon_name: 'view-grid-symbolic',
        });
        window.add(menuPage);

        const togglesGroup = new Adw.PreferencesGroup({
            title: _('Quick toggles (Wi-Fi, Bluetooth, Power…)'),
            description: _('Adjust the toggle layout and hide buttons you do not use daily.'),
        });
        menuPage.add(togglesGroup);

        const compactRow = new Adw.ComboRow({
            title: _('Toggle style'),
            subtitle: _('Compact shows icons only (4 per row); full keeps icon, title, and status (2 per row)'),
            model: Gtk.StringList.new([
                _('Full'),
                _('Compact'),
            ]),
        });
        bindBoolComboRow(settings, signalIds, 'compact-toggles', compactRow, 1);
        togglesGroup.add(compactRow);

        const hideTogglesExpander = new Adw.ExpanderRow({
            title: _('Choose toggles to hide'),
            subtitle: _('Wi-Fi and Bluetooth always remain visible; other toggles can be hidden'),
            expanded: false,
        });
        togglesGroup.add(hideTogglesExpander);

        const hideableToggleItems = [
            ['hide-toggle-power-profiles', _('Hide Power Mode'), _('Performance, balanced, and power saver toggle')],
            ['hide-toggle-night-light', _('Hide Night Light'), _('Blue light filter toggle')],
            ['hide-toggle-dark-mode', _('Hide Dark Style'), _('Light and dark appearance toggle')],
            ['hide-toggle-do-not-disturb', _('Hide Do Not Disturb'), _('Silence notification banners toggle')],
            ['hide-toggle-airplane-mode', _('Hide Airplane Mode'), _('Disable all wireless connections toggle')],
            ['hide-toggle-backlight', _('Hide Keyboard Backlight'), _('Keyboard lighting toggle (when supported)')],
            ['hide-toggle-auto-rotate', _('Hide Auto Rotate'), _('Screen rotation lock (useful on tablets and 2-in-1s)')],
        ];
        for (const [key, title, subtitle] of hideableToggleItems) {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            hideTogglesExpander.add_row(row);
        }

        const calendarGroup = new Adw.PreferencesGroup({
            title: _('Calendar'),
            description: _('The calendar opens from its dedicated button in the menu top bar with two tabs.'),
        });
        menuPage.add(calendarGroup);

        addSwitchRow(
            calendarGroup,
            settings,
            'hide-weather',
            _('Hide weather'),
            _('Hide the weather forecast card in the calendar submenu')
        );

        addSwitchRow(
            calendarGroup,
            settings,
            'hide-events',
            _('Disable calendar events'),
            _('Disable calendar event queries and hide day markers and schedule cards')
        );

        // =====================================================================
        // Page 2: Top Bar
        // =====================================================================
        const barPage = new Adw.PreferencesPage({
            title: _('Top Bar'),
            icon_name: 'preferences-desktop-display-symbolic',
        });
        window.add(barPage);

        const barIconsGroup = new Adw.PreferencesGroup({
            title: _('Top bar icon size'),
            description: _('Resize status icons in the top bar (Wi-Fi, sound, battery, and indicators).'),
        });
        barPage.add(barIconsGroup);

        addSwitchRow(
            barIconsGroup,
            settings,
            'panel-icon-custom-size',
            _('Use custom icon size'),
            _('Turn off to restore the default GNOME size (16 px)')
        );

        const iconSizeSpin = new Adw.SpinRow({
            title: _('Icon size (pixels)'),
            subtitle: _('14 px gives a more compact bar; 16 px is the system default'),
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
            title: _('Top bar cleanup'),
            description: _('Hide extra top bar indicators you do not need to see all the time.'),
        });
        barPage.add(barCleanGroup);

        addSwitchRow(
            barCleanGroup,
            settings,
            'hide-keyboard-indicator',
            _('Hide keyboard layout indicator'),
            _('Remove the keyboard language label (e.g. en / pt) from the top bar')
        );

        addSwitchRow(
            barCleanGroup,
            settings,
            'hide-a11y-indicator',
            _('Hide accessibility icon'),
            _('Remove the accessibility indicator from the top bar')
        );

        // =====================================================================
        // Page 3: System
        // =====================================================================
        const systemPage = new Adw.PreferencesPage({
            title: _('System'),
            icon_name: 'preferences-system-symbolic',
        });
        window.add(systemPage);

        const bannerGroup = new Adw.PreferencesGroup({
            title: _('Notification banners'),
            description: _('Choose where notification popups appear and make their width more compact.'),
        });
        systemPage.add(bannerGroup);

        const bannerPosRow = new Adw.ComboRow({
            title: _('Banner position'),
            subtitle: _('Screen corner or edge used for incoming notifications'),
            model: Gtk.StringList.new([
                _('Top Left'),
                _('Top Right'),
                _('Bottom Left'),
                _('Bottom Right'),
                _('Center (Top)'),
                _('Center (Bottom)'),
            ]),
        });
        bindEnumComboRow(settings, signalIds, 'notification-banner-position', bannerPosRow, [
            'top-left',
            'top-right',
            'bottom-left',
            'bottom-right',
            'top-center',
            'bottom-center',
        ]);
        bannerGroup.add(bannerPosRow);

        addSwitchRow(
            bannerGroup,
            settings,
            'notification-banner-custom-width',
            _('Use custom width'),
            _('GNOME banners are wide by default; enable to make them narrower')
        );

        const widthSpinRow = new Adw.SpinRow({
            title: _('Banner width (pixels)'),
            subtitle: _('Between 320 and 380 px usually feels well balanced'),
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
            title: _('Preview notification banner'),
            subtitle: _('Send a sample notification using the position and width selected above'),
        });
        const testBtn = new Gtk.Button({
            label: _('Test banner'),
            valign: Gtk.Align.CENTER,
        });
        testBtn.add_css_class('suggested-action');
        testBtn.connect('clicked', () => sendTestNotification());
        testRow.add_suffix(testBtn);
        testRow.activatable_widget = testBtn;
        bannerGroup.add(testRow);

        const osdGroup = new Adw.PreferencesGroup({
            title: _('On-screen indicator (OSD)'),
            description: _('Position of the floating volume and brightness indicator.'),
        });
        systemPage.add(osdGroup);

        const osdPosRow = new Adw.ComboRow({
            title: _('OSD position'),
            model: Gtk.StringList.new([
                _('Top Left'),
                _('Top Right'),
                _('Bottom Left'),
                _('Bottom Right'),
                _('Center (Top)'),
                _('Center'),
                _('Center (Bottom)'),
            ]),
        });
        bindEnumComboRow(settings, signalIds, 'osd-position', osdPosRow, [
            'top-left',
            'top-right',
            'bottom-left',
            'bottom-right',
            'top-center',
            'center',
            'bottom-center',
        ]);
        osdGroup.add(osdPosRow);

        const sessionGroup = new Adw.PreferencesGroup({
            title: _('Session and windows'),
            description: _('Startup screen and background window attention behavior.'),
        });
        systemPage.add(sessionGroup);

        const startupRow = new Adw.ComboRow({
            title: _('Startup screen'),
            subtitle: _('Choose what appears right after login (applies on next login)'),
            model: Gtk.StringList.new([
                _('Desktop'),
                _('Overview'),
            ]),
        });
        bindEnumComboRow(settings, signalIds, 'startup-status', startupRow, [
            'desktop',
            'overview',
        ]);
        sessionGroup.add(startupRow);

        const attentionRow = new Adw.ComboRow({
            title: _('“Window is ready” notifications'),
            subtitle: _('What to do when a background app requests attention'),
            model: Gtk.StringList.new([
                _('Focus window'),
                _('Hide notice'),
                _('GNOME default'),
            ]),
        });
        bindEnumComboRow(settings, signalIds, 'window-demands-attention', attentionRow, [
            'focus',
            'ignore',
            'default',
        ]);
        sessionGroup.add(attentionRow);
    }
}
