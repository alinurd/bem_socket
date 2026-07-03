// sdk/rt-client.js
// Contoh SDK client untuk bemSocket.
// Dependensi: socket.io-client (sudah ada di devDependencies project ini).
//
// Penggunaan:
//   const RTClient = require('./rt-client');
//   const client = new RTClient('http://localhost:8006', { appKey, token });
//   await client.connect();
//   await client.subscribe('private-orders.alice');
//   client.on('order.updated', (data) => console.log(data));

const { io } = require('socket.io-client');

class RTClient {
  /**
   * @param {string} serverUrl  URL bemSocket, contoh: 'http://localhost:8006'
   * @param {{ appKey: string, token: string }} auth
   */
  constructor(serverUrl, { appKey, token }) {
    this._url = serverUrl;
    this._appKey = appKey;
    this._token = token;
    this._socket = null;
    this._handlers = new Map(); // event → [handler, ...]
  }

  /**
   * Konek ke bemSocket.
   * @returns {Promise<void>}
   */
  connect() {
    return new Promise((resolve, reject) => {
      this._socket = io(this._url, {
        auth: { app_key: this._appKey, token: this._token },
        transports: ['polling', 'websocket'],
      });

      // Pasang handler yang sudah didaftarkan sebelum connect
      for (const [event, handlers] of this._handlers.entries()) {
        for (const handler of handlers) {
          this._socket.on(event, handler);
        }
      }

      this._socket.once('connect', resolve);
      this._socket.once('connect_error', (err) => {
        this._socket = null;
        reject(err);
      });
    });
  }

  /**
   * Subscribe ke sebuah channel.
   * @param {string} channel
   * @returns {Promise<{ status: string, channel: string }>}
   */
  subscribe(channel) {
    return new Promise((resolve, reject) => {
      if (!this._socket) return reject(new Error('Belum terhubung. Panggil connect() dulu.'));
      this._socket.emit('subscribe', { channel }, (res) => {
        if (res.status === 'success') resolve(res);
        else reject(Object.assign(new Error(res.error), { code: res.code }));
      });
    });
  }

  /**
   * Unsubscribe dari sebuah channel.
   * @param {string} channel
   * @returns {Promise<{ status: string, channel: string }>}
   */
  unsubscribe(channel) {
    return new Promise((resolve, reject) => {
      if (!this._socket) return reject(new Error('Belum terhubung.'));
      this._socket.emit('unsubscribe', { channel }, resolve);
    });
  }

  /**
   * Daftarkan handler untuk event tertentu.
   * Bisa dipanggil sebelum atau setelah connect().
   * @param {string} event
   * @param {Function} handler
   * @returns {RTClient}  (chainable)
   */
  on(event, handler) {
    if (!this._handlers.has(event)) this._handlers.set(event, []);
    this._handlers.get(event).push(handler);
    if (this._socket) this._socket.on(event, handler);
    return this;
  }

  /**
   * Hapus handler untuk event tertentu.
   * @param {string} event
   * @param {Function} handler
   * @returns {RTClient}
   */
  off(event, handler) {
    const list = this._handlers.get(event);
    if (list) this._handlers.set(event, list.filter((h) => h !== handler));
    if (this._socket) this._socket.off(event, handler);
    return this;
  }

  /**
   * Daftar channel yang sedang di-subscribe.
   * @returns {Promise<string[]>}
   */
  subscriptions() {
    return new Promise((resolve, reject) => {
      if (!this._socket) return reject(new Error('Belum terhubung.'));
      this._socket.emit('subscriptions', (res) => resolve(res.channels || []));
    });
  }

  /** Socket ID dari koneksi aktif (atau null). */
  get socketId() {
    return this._socket ? this._socket.id : null;
  }

  /** Putuskan koneksi. */
  disconnect() {
    if (this._socket) {
      this._socket.disconnect();
      this._socket = null;
    }
  }
}

module.exports = RTClient;
