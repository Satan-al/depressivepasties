"""Add the optional lyrics component to the existing Qt Saturday overlay.

Usage: python tools/add_lyrics_window.py PATH_TO_OVERLAY.pyw
Creates a backup and refuses an unfamiliar layout. No credentials are touched.
"""
import ast
from pathlib import Path
import sys


WINDOW_CREATION = '''        lyrics_w = min(600, max(320, sw - 40))
        lyrics_h = min(260, max(160, int(sh * 0.28)))
        create_music_window(
            "music_lyrics",
            QRect(left + (sw - lyrics_w)//2, bottom - 150 - lyrics_h, lyrics_w, lyrics_h)
        )
'''

LYRICS_WINDOW = '''
class LyricsWindow(PanelWindow):
    """One interactive HWND, with a compact reopen button or a resizable browser."""

    def __init__(self, geometry):
        self.expanded_geometry = None
        self.grip = None
        super().__init__("music_lyrics", geometry)
        self.setMinimumSize(300, 160)
        self.grip = QSizeGrip(self)
        self.grip.setToolTip("Потяни, чтобы изменить размер окна")
        self.grip.setFixedSize(22, 22)
        self.place_grip()
        self.grip.show()
        self.view.page().lyrics_window = self

    def place_grip(self):
        if self.grip is not None:
            self.grip.move(self.width() - self.grip.width(), self.height() - self.grip.height())
            self.grip.raise_()

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self.place_grip()

    def set_compact(self, compact):
        if compact == (self.expanded_geometry is not None):
            return
        if compact:
            self.expanded_geometry = self.geometry()
            area = self.screen().availableGeometry()
            self.grip.hide()
            self.setMinimumSize(1, 1)
            self.setGeometry(area.right() - 103, min(area.top() + 380, area.bottom() - 40), 94, 38)
        else:
            geometry, self.expanded_geometry = self.expanded_geometry, None
            self.setMinimumSize(300, 160)
            self.setGeometry(geometry)
            self.grip.show()
            self.place_grip()

'''


def patch(source):
    if 'class LyricsWindow(PanelWindow):' in source:
        return source

    def replace_once(old, new):
        nonlocal source
        if source.count(old) != 1:
            raise ValueError('Unrecognized overlay layout; file was not changed')
        source = source.replace(old, new)

    # Upgrade both the original RAR and the first lyrics-window release.
    if WINDOW_CREATION not in source:
        replace_once('        player_w = 600\n', WINDOW_CREATION + '        player_w = 600\n')
    replace_once('    base.setQuery(query)', '    query += "&nativeLyrics=2"\n    base.setQuery(query)')
    replace_once('QVBoxLayout, QLabel\n', 'QVBoxLayout, QLabel, QSizeGrip\n')
    replace_once('CSS_LIVE =', LYRICS_WINDOW + '\nCSS_LIVE =')
    replace_once('        win = PanelWindow(component, geometry)',
                 '        win = LyricsWindow(geometry) if component == "music_lyrics" else PanelWindow(component, geometry)')
    replace_once("        if '[OVERLAY_PAUSE]' in message:", '''        lyrics_window = getattr(self, "lyrics_window", None)
        if lyrics_window and message in ("[LYRICS_COMPACT]", "[LYRICS_EXPANDED]"):
            lyrics_window.set_compact(message == "[LYRICS_COMPACT]")
            return
        if '[OVERLAY_PAUSE]' in message:''')
    replace_once('    if enabled:\n        user32.SetWindowLongW', '''    if bool(ex & WS_EX_TRANSPARENT) == enabled:
        return
    if enabled:
        user32.SetWindowLongW''')
    replace_once('0x0002 | 0x0001)', '0x0002 | 0x0001 | 0x0004 | 0x0010)  # Keep z-order and focus')
    # Loading several WebEngine pages must not repeatedly steal focus.
    replace_once('''            self.activateWindow()
            self.raise_()
            QTimer.singleShot(100, lambda: self.activateWindow())
            QTimer.singleShot(200, lambda: self.activateWindow())
''', '')
    ast.parse(source)
    return source


if __name__ == '__main__':
    target = Path(sys.argv[1]).resolve()
    original = target.read_text(encoding='utf-8-sig')
    updated = patch(original)
    if updated == original:
        print('Lyrics window already installed')
    else:
        backup = target.with_suffix(target.suffix + '.before-interactive-lyrics')
        if not backup.exists():
            backup.write_bytes(target.read_bytes())
        target.write_text(updated, encoding='utf-8')
        print('Lyrics window installed; restart the overlay after publishing the site')
