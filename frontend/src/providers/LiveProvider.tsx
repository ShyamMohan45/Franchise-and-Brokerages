'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Socket } from 'socket.io-client';
import { api, API_HOST_URL, STAGING_API_CONFIG_ERROR } from '@/lib/api';
import { useAuth } from './AuthProvider';

const Live = createContext<Socket | null>(null);
const enabled = process.env.NEXT_PUBLIC_REALTIME_ENABLED === 'true' && !STAGING_API_CONFIG_ERROR;

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const id = user?.id || user?._id;
  const queries = useQueryClient();
  const [session, setSession] = useState<{ id: string; socket: Socket } | null>(null);
  useEffect(() => {
    if (!id || !enabled || !API_HOST_URL) return;
    let stopped = false;
    let socket: Socket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let refresh: ReturnType<typeof setTimeout>;
    let delay = 2000;
    function notifications() {
      clearTimeout(refresh);
      refresh = setTimeout(() => void queries.invalidateQueries({queryKey:['notifications',id]}), 250);
    }
    function reconnect() {
      if (stopped) return;
      socket?.removeAllListeners().disconnect();
      setSession(null);
      clearTimeout(retry);
      retry = setTimeout(connect, delay + Math.random()*1000);
      delay = Math.min(delay*2,60000);
    }
    async function connect() {
      try {
        const {io} = await import('socket.io-client');
        if (stopped) return;
        const res = await api.post<{token:string}>('/live/ticket');
        if (stopped) return;
        if (!res.data?.token) return reconnect();
        const client = socket = io(API_HOST_URL, {
          auth:{ token:res.data.token }, transports:['websocket'], reconnection:false, timeout:10000
        });
        client.on('connect', () => {
          delay = 2000;
          setSession({ id:id!, socket:client });
          notifications();
        });
        client.on('notifications', notifications);
        client.on('connect_error', reconnect);
        client.on('disconnect', reconnect);
      } catch { reconnect(); }
    }
    void connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(refresh);
      socket?.removeAllListeners().disconnect();
    };
  },[id,queries]);
  return <Live.Provider value={session && session.id === id ? session.socket : null}>{children}</Live.Provider>;
}

export function usePipeline(refresh: () => Promise<void>) {
  const socket = useContext(Live);
  const callback = useRef(refresh);
  useEffect(() => { callback.current = refresh; });
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (timer || document.hidden) return;
      timer = setTimeout(() => {
        timer = undefined;
        void callback.current().catch(()=>{});
      }, 1200);
    }
    socket?.on('pipeline', schedule);
    if (socket) schedule();
    const fallback = setInterval(schedule, 90000);
    document.addEventListener('visibilitychange',schedule);
    return () => {
      clearInterval(fallback);
      clearTimeout(timer);
      socket?.off('pipeline',schedule);
      document.removeEventListener('visibilitychange',schedule);
    };
  },[socket]);
}

export function useRoomLive(room: string, active: boolean, refresh: () => Promise<void>, seen?: string) {
  const socket = useContext(Live);
  const [joined,setJoined] = useState(false);
  const [online,setOnline] = useState(false);
  const [typing,setTyping] = useState(false);
  const [receipt,setReceipt] = useState('');
  const callback = useRef(refresh);
  useEffect(() => { callback.current = refresh; });
  useEffect(() => {
    if (!enabled || !active || !room) return;
    let disposed = false;
    let onlineTimer: ReturnType<typeof setTimeout>;
    let typingTimer: ReturnType<typeof setTimeout>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule(target = room) {
      if (target !== room || timer || document.hidden) return;
      timer = setTimeout(() => {
        timer = undefined;
        void callback.current().catch(()=>{});
      },200);
    }
    function presence() {
      if (!document.hidden) socket?.volatile.emit('activity','online');
    }
    function activity(data: {room:string;kind:string;message?:string}) {
      if (data.room !== room) return;
      setOnline(true);
      clearTimeout(onlineTimer);
      onlineTimer = setTimeout(()=>setOnline(false),29000);
      if (data.kind === 'typing') {
        setTyping(true);
        clearTimeout(typingTimer);
        typingTimer = setTimeout(()=>setTyping(false),3000);
      }
      if (data.kind === 'seen' && data.message) setReceipt(data.message);
    }
    function visible() { schedule(); presence(); }
    socket?.on('messages',schedule);
    socket?.on('activity',activity);
    socket?.emit('watch',room,()=>{
      if (!disposed) { setJoined(true); presence(); schedule(); }
    });
    const poll = setInterval(()=>schedule(),socket ? 45000 : 15000);
    const pulse = setInterval(presence,12000);
    document.addEventListener('visibilitychange',visible);
    schedule();
    return () => {
      disposed = true;
      socket?.off('messages',schedule);
      socket?.off('activity',activity);
      socket?.emit('watch','');
      clearInterval(poll);
      clearInterval(pulse);
      clearTimeout(timer);
      clearTimeout(typingTimer);
      clearTimeout(onlineTimer);
      document.removeEventListener('visibilitychange',visible);
      setJoined(false); setOnline(false); setTyping(false); setReceipt('');
    };
  },[room,active,socket]);
  useEffect(()=>{
    if (!joined || !seen || !active) return;
    const node = document.querySelector('[data-live-message="' + CSS.escape(seen) + '"]');
    if (!node) return;
    let visible = false;
    let timer: ReturnType<typeof setTimeout>;
    function read() {
      clearTimeout(timer);
      if (visible && !document.hidden) timer = setTimeout(()=>socket?.emit('activity','seen',seen),1100);
    }
    const observer = new IntersectionObserver(([entry])=>{ visible = entry.isIntersecting; read(); });
    observer.observe(node);
    document.addEventListener('visibilitychange',read);
    return ()=>{ observer.disconnect(); clearTimeout(timer); document.removeEventListener('visibilitychange',read); };
  },[joined,seen,socket,active]);
  const last = useRef(0);
  return {
    receipt,
    label: !enabled ? '' : !joined ? 'Auto-refresh' : typing ? 'Someone is typing…' : online ? 'Participant online' : 'Live',
    typing() {
      if (joined && Date.now()-last.current > 1200) {
        last.current = Date.now();
        socket?.volatile.emit('activity','typing');
      }
    }
  };
}
