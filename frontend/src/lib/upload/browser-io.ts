import {api} from '../api';
import type {UploaderIO} from './uploader';

export const browserIO: UploaderIO = {
  call: (path, init) => api(path, init),
  putPart(url, body, onProgress, signal) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const etag = xhr.getResponseHeader('etag');
          if (!etag) reject(new Error('Storage did not return an ETag header'));
          else resolve(etag);
        } else {
          reject(new Error(`Part upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error uploading part'));
      xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
      signal.addEventListener('abort', () => xhr.abort(), {once: true});
      xhr.send(body);
    });
  },
  store: {
    getItem: (k) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(k)),
    setItem: (k, v) => {
      if (typeof localStorage !== 'undefined') localStorage.setItem(k, v);
    },
    removeItem: (k) => {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(k);
    },
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};
