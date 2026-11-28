'use strict';
// Trader Studio — empty template chat backend.
// Completely isolated from Base Studio's engine, swarm, plugins, brain, and workspace pipeline.
// Replace `send`, `note`, and `cancel` below when building the Trader backend.

function send(_contents, _req, job) {
  setImmediate(() => {
    if (!job || job.cancelled) return;
    job.emit('delta', 'Trader Studio backend is an empty template.');
    job.end();
  });
}

function note(_id, _text, _noteId) {
  return false;
}

function cancel(_id) {}

module.exports = {
  send,
  note,
  cancel,
};
