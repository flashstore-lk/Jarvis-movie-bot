"use client";

import { useEffect, useMemo, useState } from "react";

type Chat = {
  jid: string; display_name: string;
  chat_type: "private" | "group" | "community" | "broadcast" | "channel" | "other";
  delivery_supported: boolean; support_reason?: string | null;
};
type Props = {
  onSaved?: () => void;
  busy?: boolean;
};

const labels: Record<Chat["chat_type"], string> = {
  private: "Private Chats", group: "Groups", community: "Communities",
  broadcast: "Broadcast Lists", channel: "Channels", other: "Other"
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: {
    "Content-Type": "application/json", ...(init?.headers || {})
  }});
  const body = await response.json();
  if (!response.ok || body.success === false) throw new Error(body.message || `Request failed (${response.status})`);
  return body;
}

export default function ChatSelector({ onSaved, busy = false }: Props) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [filter, setFilter] = useState<"all" | Chat["chat_type"]>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [label, setLabel] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [sync, setSync] = useState<{status:string;chats_found:number;error_message?:string|null}|null>(null);

  async function refresh() {
    const data = await request<{chats:Chat[];sync:any}>("/api/chats");
    setChats(data.chats || []);
    setSync(data.sync || null);
  }
  useEffect(() => { void refresh().catch(e => setError(e.message)); }, []);

  async function startSync() {
    setLoading(true); setError(""); setStatus("Starting WhatsApp chat refresh…");
    try {
      await request("/api/chats", { method: "POST", body: "{}" });
      setStatus("Refresh queued. Keep this page open and refresh the list shortly.");
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not refresh chats."); }
    finally { setLoading(false); }
  }

  async function save() {
    const chat = chats.find(c => c.jid === selected);
    if (!chat || !chat.delivery_supported) return;
    setLoading(true); setError(""); setStatus("");
    try {
      await request("/api/settings/destinations", { method:"POST", body:JSON.stringify({
        label: label.trim() || chat.display_name, waJid: chat.jid, isDefault: false
      })});
      setStatus("WhatsApp destination saved.");
      setLabel(""); onSaved?.();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save destination."); }
    finally { setLoading(false); }
  }

  const visible = useMemo(() => chats.filter(c =>
    (filter === "all" || c.chat_type === filter) &&
    `${c.display_name} ${c.jid}`.toLowerCase().includes(search.toLowerCase())
  ), [chats, filter, search]);

  return <div className="jarvis-chat-selector">
    <div className="jcs-toolbar">
      <div><strong>WhatsApp chat directory</strong><small>{chats.length} chats synced</small></div>
      <button type="button" className="secondary-button" disabled={loading || busy} onClick={startSync}>
        {loading ? "Please wait…" : "↻ Refresh WhatsApp Chats"}
      </button>
    </div>
    {sync && <p className="jcs-sync">Last sync: {sync.status}{sync.status === "completed" ? ` · ${sync.chats_found} chats` : ""}{sync.error_message ? ` · ${sync.error_message}` : ""}</p>}
    <input aria-label="Search chats" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search chat name…" />
    <div className="jcs-filters">
      {(["all","private","group","community","broadcast","channel","other"] as const).map(type =>
        <button type="button" key={type} className={filter===type?"active":""} onClick={()=>setFilter(type)}>
          {type==="all"?"All":type==="private"?"Private":type==="group"?"Groups":type==="community"?"Communities":type==="broadcast"?"Broadcasts":type==="channel"?"Channels":"Other"}
        </button>
      )}
    </div>
    <div className="jcs-list">
      {visible.length===0 ? <p className="jcs-empty">No chats found. Run “Refresh WhatsApp Chats” after WhatsApp is connected.</p> :
        visible.map(chat=><button type="button" key={chat.jid} className={`jcs-chat ${selected===chat.jid?"selected":""}`} onClick={()=>{setSelected(chat.jid);setLabel(chat.display_name);}}>
          <span><strong>{chat.display_name}</strong><small>{labels[chat.chat_type]} · {chat.jid}</small></span>
          <span className={chat.delivery_supported?"jcs-supported":"jcs-unsupported"}>{chat.delivery_supported?"Selectable":chat.support_reason || "Not supported"}</span>
        </button>)
      }
    </div>
    <div className="jcs-save">
      <input value={label} onChange={e=>setLabel(e.target.value)} placeholder="Destination label (optional)" />
      <button type="button" className="primary-button" disabled={loading || busy || !selected || !chats.find(c=>c.jid===selected)?.delivery_supported} onClick={save}>Save selected chat</button>
    </div>
    {status && <p className="jcs-status">{status}</p>}
    {error && <p className="inline-error">{error}</p>}
  </div>;
}
