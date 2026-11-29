'use strict';
// Simple JSON-file database with atomic writes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EMPTY = () => ({
  settings: {
    familyName: 'משפחת קפלן',
    calendarSrc: '',
  },
  children: [],   // {name, pin, photo}
  tasks: [],      // {id, child, text, date: 'YYYY-MM-DD'|null, time: 'HH:MM'|null, done: bool, createdAt}
  wallet: [],     // {id, child, amount, note, at}
  messages: [],   // {id, text, at, hours}
  devices: [],    // sha256 of device tokens allowed to view the dashboard
});

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    fs.mkdirSync(dir, { recursive: true });
    this.data = EMPTY();
    if (fs.existsSync(this.file)) {
      Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file);
  }

  static id() { return crypto.randomBytes(6).toString('hex'); }
}

module.exports = { Store };
