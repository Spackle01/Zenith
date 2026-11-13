---
id: image-sourcing
title: Image sourcing
use: Find freely licensed pictures that fit the layout, store them in the workspace and credit them correctly.
sources: Wikimedia Commons API; Creative Commons licence terms
---
- Use image_search: it returns freely licensed pictures from Wikimedia Commons with size, author and licence. Search for the precise subject; the scientific or official name often finds the best pictures.
- Choose for the layout: at least 1600 px on the long side for a full-bleed picture, a clear subject, a calm area where text will sit, and a format (portrait or landscape) that fits its place. One excellent picture beats five average ones.
- Keep one look across a piece: similar light, colour temperature and distance.
- Save each chosen picture into the workspace with web_fetch and save_as (`assets/img/<short-name>.jpg`), using the address from the result. Pictures linked from the web break when the user is offline.
- Record for each file its title, author, licence and source page in `assets/img/credits.md`. Licences that require credit (CC BY, CC BY-SA) are credited in the piece itself (a small credits line or a last slide); public domain and CC0 need none.
- Never use a picture whose licence you do not know.
- Tell the others exactly what there is: post the file names on the board, each with a one-line description and its pixel size.
- No suitable photograph: say so and suggest a drawn diagram instead of settling for a poor picture.
