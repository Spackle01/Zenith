---
id: structure-and-contract
title: Structure and contract
use: Split a build into parts that fit: shared values, skeleton, exact contracts
sources: Zenith harness; Anthropic engineering, "How we built our multi-agent research system" (2025)
---
Parts fit only when what they share is written down before they are built. Do that quickly and exactly; leave the rest to the builders.

**Within the first minutes**
1. Decide the form, how the user starts it. A web piece opens from disk by double-click unless the user wants otherwise: one `index.html`, classic scripts on one global object (`window.App = {}`), no ES modules, import maps or `fetch` of local files (browsers block them on file://), libraries in `lib/`.
2. Split by file so that no two builders edit one file. A good part is a whole module one agent builds alone in a few minutes; fewer parts are fewer seams.
3. Write the shared file yourself (`src/shared.js` or similar): every value two parts must agree on, from sizes, positions and anchors to colour and type tokens, event names and shared shapes. Builders read it; only you change it.
4. Write the skeleton: `index.html` with the load order and the empty containers with their ids, and per part one stub line with the exact thing it must provide (`App.Player = { init(scene), update(dt), pos }`).
5. Publish the contract with blueprint_write, naming the shared files: per part its file, the functions with parameters and return shapes, what it may call of the others, its checks. Exact names and numbers, no prose.

**A good contract**
- Every seam appears twice with the same name: for the part that provides it and the part that uses it.
- Data flows one way where possible; parts talk through the global object and events, never into each other's internals.
- It says who owns each DOM id, CSS class prefix and global name, so nothing collides, and what is out of scope, so nobody builds it twice.
- When something is wrong, the shared file and the contract change first and the builders are told; nobody patches around it inside one part.
