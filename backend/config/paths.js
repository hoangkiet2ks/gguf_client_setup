const path = require('path');

// Runtime data stays at the project root independently of the launch directory.
const PROJECT_ROOT = path.resolve(__dirname, '../..');
module.exports = { PROJECT_ROOT };
