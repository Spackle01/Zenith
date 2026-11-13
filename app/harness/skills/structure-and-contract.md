---
id: structure-and-contract
title: Structure and contract
use: Split a build into parts that fit: the form of the result, one shared file of values, a skeleton, and an exact contract per part.
sources: Zenith harness; Anthropic engineering, "How we built our multi-agent research system" (2025)
---
Parts fit only when what they share is written down before they are built. Write that down, quickly and exactly, and leave everything else to the builders.

**Within the first minutes**
1. Decide the form: how the user starts the result. A web piece opens from disk by double-click unless the user wants otherwise: one `index.html`, classic scripts that hang everything on one global object (`window.App = {}`), no ES modules, import maps or `fetch` of local files (browsers block them on file://), libraries stored in `lib/`.
2. Split into parts by file, so that no two builders edit the same file. A good part is a whole module that one agent can build alone in a few minutes. Fewer parts are fewer seams.
3. Write the shared file yourself (`src/shared.js` or similar): every value two parts must agree on. Sizes, positions and anchors, colour and type tokens, the names of events, the shape of shared data. Builders read it; only you change it.
4. Write the skeleton: `index.html` with the load order and the empty containers with their ids, and for each part one stub line showing the exact thing it must provide (`App.Player = { init(scene), update(dt), pos }`).
5. Publish the contract with blueprint_write and name the shared files: for each part its file, the functions it provides with parameters and return shapes, what it may call of the others, and its checks. Exact names and numbers, no prose.

**A good contract**
- Every seam appears twice, with the same name: once for the part that provides it and once for the part that uses it.
- Data flows one way where possible. Parts talk through the global object and through events, never by reaching into each other's internals.
- It says who owns each DOM id, each CSS class prefix and each global name, so that nothing collides.
- It says what is out of scope, so that nobody builds it twice.
- When something turns out wrong, the shared file and the contract change first, and the builders are told. Nobody patches around it inside one part.
