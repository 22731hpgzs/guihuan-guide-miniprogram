/** Thin persistence wrapper backed by synchronous Mini Program storage. */
const config = require('../config');

function get(key, fallback) {
  try {
    const raw = wx.getStorageSync(config.storagePrefix + key);
    if (raw === '' || raw === undefined || raw === null) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    return fallback;
  }
}

function set(key, value) {
  try {
    wx.setStorageSync(config.storagePrefix + key, JSON.stringify(value));
  } catch (err) {
    // Ignore storage quota or private sandbox failures.
  }
}

module.exports = { get, set };
