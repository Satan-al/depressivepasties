"""Add the optional lyrics component to the existing Qt Saturday overlay.

Usage: python tools/add_lyrics_window.py PATH_TO_OVERLAY.pyw
Creates a backup and refuses an unfamiliar layout. No credentials are touched.
"""
import ast
from pathlib import Path
import sys


def patch(source):
    if '"music_lyrics"' in source:
        return source
    anchor = '        player_w = 600\n'
    main_marker = "document.documentElement.classList.add('overlay-live');"
    if source.count(anchor) != 1 or source.count(main_marker) != 1:
        raise ValueError('Unrecognized overlay layout; file was not changed')
    source = source.replace(main_marker, "document.documentElement.classList.add('overlay-live', 'native-lyrics-window');")
    source = source.replace(anchor, '''        lyrics_w = min(600, max(320, sw - 40))
        lyrics_h = min(260, max(160, int(sh * 0.28)))
        create_music_window(
            "music_lyrics",
            QRect(left + (sw - lyrics_w)//2, bottom - 150 - lyrics_h, lyrics_w, lyrics_h)
        )
''' + anchor)
    ast.parse(source)
    return source


if __name__ == '__main__':
    target = Path(sys.argv[1]).resolve()
    original = target.read_text(encoding='utf-8-sig')
    updated = patch(original)
    if updated == original:
        print('Lyrics window already installed')
    else:
        backup = target.with_suffix(target.suffix + '.before-lyrics')
        if not backup.exists():
            backup.write_bytes(target.read_bytes())
        target.write_text(updated, encoding='utf-8')
        print('Lyrics window installed; restart the overlay after publishing the site')
