'use client';

import {useEffect, useRef, useState} from 'react';

import {API_URL} from './api';
import type {LiveVideoMessage} from './types';

export function useLiveVideos(onUpdate: (m: LiveVideoMessage) => void): {connected: boolean} {
  const [connected, setConnected] = useState(false);
  const handler = useRef(onUpdate);
  handler.current = onUpdate;

  useEffect(() => {
    const source = new EventSource(`${API_URL}/v1/live`, {withCredentials: true});
    source.addEventListener('ready', () => setConnected(true));
    source.addEventListener('video', (e) => {
      try {
        handler.current(JSON.parse((e as MessageEvent<string>).data) as LiveVideoMessage);
      } catch {
        // ignore malformed messages
      }
    });
    source.onerror = () => setConnected(false);
    return () => source.close();
  }, []);

  return {connected};
}
