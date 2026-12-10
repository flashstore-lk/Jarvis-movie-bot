"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState
} from "react";

type Chat = {
  jid: string;
  display_name: string;
  chat_type:
    | "private"
    | "group"
    | "community"
    | "broadcast"
    | "channel"
    | "other";
  delivery_supported: boolean;
  support_reason?: string | null;
  last_synced_at?: string;
};

type SyncState = {
  sync_id: string;
  status: "queued" | "running" | "completed" | "failed";
  chats_found: number;
  error_message?: string | null;
  updated_at?: string;
};

type Props = {
  onSaved?: () => void;
  busy?: boolean;
};

type ApiResponse<T> = T & {
  success?: boolean;
  message?: string;
};

const labels: Record<Chat["chat_type"], string> = {
  private: "Private Chats",
  group: "Groups",
  community: "Communities",
  broadcast: "Broadcast Lists",
  channel: "Channels",
  other: "Other"
};

async function request<T>(
  url: string,
  init?: RequestInit
): Promise<ApiResponse<T>> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {})
    }
  });

  const body = await response.json();

  if (!response.ok || body.success === false) {
    throw new Error(
      body.message || `Request failed (${response.status})`
    );
  }

  return body as ApiResponse<T>;
}

export default function ChatSelector({
  onSaved,
  busy = false
}: Props) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [filter, setFilter] = useState<
    "all" | Chat["chat_type"]
  >("all");

  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [label, setLabel] = useState("");

  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const [sync, setSync] = useState<SyncState | null>(null);

  const refresh = useCallback(async () => {
    const data = await request<{
      chats: Chat[];
      sync: SyncState | null;
    }>("/api/chats");

    setChats(data.chats || []);
    setSync(data.sync || null);

    return data;
  }, []);

  // Initial directory load.
  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const data = await request<{
          chats: Chat[];
          sync: SyncState | null;
        }>("/api/chats");

        if (!active) return;

        setChats(data.chats || []);
        setSync(data.sync || null);
        setError("");
      } catch (e) {
        if (!active) return;

        setError(
          e instanceof Error
            ? e.message
            : "Could not load WhatsApp chats."
        );
      }
    }

    void load();

    return () => {
      active = false;
    };
  }, []);

  // Poll while a sync is queued or running.
  useEffect(() => {
    if (
      !sync ||
      (sync.status !== "queued" && sync.status !== "running")
    ) {
      return;
    }

    let active = true;
    let refreshing = false;

    const timer = window.setInterval(async () => {
      if (refreshing) return;

      refreshing = true;

      try {
        const data = await request<{
          chats: Chat[];
          sync: SyncState | null;
        }>("/api/chats");

        if (!active) return;

        setChats(data.chats || []);
        setSync(data.sync || null);

        if (data.sync?.status === "completed") {
          setStatus(
            `Chat sync completed. ${data.sync.chats_found} chats found.`
          );
          setError("");
        } else if (data.sync?.status === "failed") {
          setError(
            data.sync.error_message ||
              "WhatsApp chat sync failed."
          );
        }
      } catch (e) {
        if (active) {
          setError(
            e instanceof Error
              ? e.message
              : "Could not refresh chat sync status."
          );
        }
      } finally {
        refreshing = false;
      }
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sync?.status, sync?.sync_id]);

  async function startSync() {
    setLoading(true);
    setError("");
    setStatus("Starting WhatsApp chat refresh…");

    try {
      const data = await request<{
        syncId: string;
        status: string;
      }>("/api/chats", {
        method: "POST",
        body: "{}"
      });

      setStatus(
        "Chat refresh queued. Waiting for the WhatsApp worker…"
      );

      await refresh();

      if (!data.syncId) {
        setStatus("Chat refresh request submitted.");
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not start chat refresh."
      );
      setStatus("");
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    const chat = chats.find(
      (item) => item.jid === selected
    );

    if (!chat || !chat.delivery_supported) {
      setError("Choose a supported WhatsApp chat or group.");
      return;
    }

    setLoading(true);
    setError("");
    setStatus("");

    try {
      await request("/api/settings/destinations", {
        method: "POST",
        body: JSON.stringify({
          label: label.trim() || chat.display_name,
          waJid: chat.jid,
          isDefault: false
        })
      });

      setStatus("WhatsApp destination saved.");
      setLabel("");
      setSelected("");

      onSaved?.();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not save destination."
      );
    } finally {
      setLoading(false);
    }
  }

  const visible = useMemo(() => {
    const cleanSearch = search.trim().toLowerCase();

    return chats.filter((chat) => {
      const matchesFilter =
        filter === "all" || chat.chat_type === filter;

      const matchesSearch =
        !cleanSearch ||
        `${chat.display_name} ${chat.jid}`
          .toLowerCase()
          .includes(cleanSearch);

      return matchesFilter && matchesSearch;
    });
  }, [chats, filter, search]);

  const selectedChat = chats.find(
    (chat) => chat.jid === selected
  );

  const syncing =
    sync?.status === "queued" ||
    sync?.status === "running";

  return (
    <div className="jarvis-chat-selector">
      <div className="jcs-toolbar">
        <div>
          <strong>WhatsApp chat directory</strong>
          <small>
            {chats.length} chats in directory
          </small>
        </div>

        <button
          type="button"
          className="secondary-button"
          disabled={loading || busy || syncing}
          onClick={() => void startSync()}
        >
          {syncing
            ? "Sync in progress…"
            : loading
              ? "Please wait…"
              : "↻ Refresh WhatsApp Chats"}
        </button>
      </div>

      {sync && (
        <p className="jcs-sync">
          Sync status: <strong>{sync.status}</strong>
          {sync.status === "completed"
            ? ` · ${sync.chats_found} chats found`
            : ""}
          {sync.error_message
            ? ` · ${sync.error_message}`
            : ""}
        </p>
      )}

      <input
        aria-label="Search WhatsApp chats"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search chat or group name…"
      />

      <div className="jcs-filters">
        {(
          [
            "all",
            "private",
            "group",
            "community",
            "broadcast",
            "channel",
            "other"
          ] as const
        ).map((type) => (
          <button
            type="button"
            key={type}
            className={filter === type ? "active" : ""}
            onClick={() => setFilter(type)}
          >
            {type === "all"
              ? "All"
              : type === "private"
                ? "Private"
                : type === "group"
                  ? "Groups"
                  : type === "community"
                    ? "Communities"
                    : type === "broadcast"
                      ? "Broadcasts"
                      : type === "channel"
                        ? "Channels"
                        : "Other"}
          </button>
        ))}
      </div>

      <div className="jcs-list">
        {visible.length === 0 ? (
          <p className="jcs-empty">
            {chats.length === 0
              ? "No chats found yet. Connect WhatsApp and refresh the chat directory."
              : "No chats match your search or selected filter."}
          </p>
        ) : (
          visible.map((chat) => (
            <button
              type="button"
              key={chat.jid}
              className={`jcs-chat ${
                selected === chat.jid ? "selected" : ""
              }`}
              onClick={() => {
                setSelected(chat.jid);
                setLabel(chat.display_name);
                setError("");
              }}
            >
              <span>
                <strong>{chat.display_name}</strong>
                <small>
                  {labels[chat.chat_type]} · {chat.jid}
                </small>
              </span>

              <span
                className={
                  chat.delivery_supported
                    ? "jcs-supported"
                    : "jcs-unsupported"
                }
              >
                {chat.delivery_supported
                  ? "Selectable"
                  : chat.support_reason || "Not supported"}
              </span>
            </button>
          ))
        )}
      </div>

      {selectedChat && (
        <p className="jcs-sync">
          Selected: <strong>{selectedChat.display_name}</strong>
          {!selectedChat.delivery_supported
            ? " — this chat cannot be used for delivery."
            : ""}
        </p>
      )}

      <div className="jcs-save">
        <input
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          maxLength={80}
          placeholder="Destination label (optional)"
        />

        <button
          type="button"
          className="primary-button"
          disabled={
            loading ||
            busy ||
            !selectedChat ||
            !selectedChat.delivery_supported
          }
          onClick={() => void save()}
        >
          Save selected chat
        </button>
      </div>

      {status && (
        <p className="jcs-status">{status}</p>
      )}

      {error && (
        <p className="inline-error">{error}</p>
      )}
    </div>
  );
}
