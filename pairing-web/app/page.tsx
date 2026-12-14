
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { QRCodeSVG } from "qrcode.react";
import ChatSelector from "../components/ChatSelector";

type Movie = {
  id: string;
  title: string;
  year?: number;
  overview?: string;
  rating?: string;
  posterUrl?: string;
  sourceUrl?: string;
  sourceBadge?: string;
  ageRating?: string;
};

type Quality = {
  label: string;
  url: string;
};

type Destination = {
  id: string;
  label: string;
  wa_jid: string;
  is_default: boolean;
};

type Job = {
  job_id: string;
  title: string;
  quality: string;
  wa_jid: string;
  status: string;
  progress: number;
  progress_message: string;
  error_message?: string | null;
  review_reason?: string | null;
  created_at: string;
};

type Pairing = {
  status?: string;
  qr_data?: string | null;
  pairing_code?: string | null;
  account_jid?: string | null;
  error_message?: string | null;
  connected?: boolean;
};

async function jsonFetch<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  const data = await response.json();

  if (!response.ok || data.success === false) {
    throw new Error(
      data.message || `Request failed (${response.status})`
    );
  }

  return data as T;
}

function qualityKey(label: string): string | null {
  const match = label.match(
    /(?:^|\D)(360|480|720|1080)\s*p?(?:\D|$)/i
  );

  return match ? `${match[1]}p` : null;
}

export default function Home() {
  const [query, setQuery] = useState("");
  const [movies, setMovies] = useState<Movie[]>([]);
  const [selected, setSelected] = useState<Movie | null>(null);

  const [qualities, setQualities] = useState<Quality[]>([]);
  const [quality, setQuality] = useState("");

  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [destination, setDestination] = useState("");

  const [jobs, setJobs] = useState<Job[]>([]);
  const [pairing, setPairing] = useState<Pairing>({
    status: "idle",
  });

  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // WhatsApp pairing status
  const refreshPairing = useCallback(async () => {
    try {
      const data = await jsonFetch<Pairing>("/api/pairing/status");
      setPairing(data);
    } catch {
      // Temporary polling errors are ignored.
    }
  }, []);

  // Delivery history
  const refreshJobs = useCallback(async () => {
    try {
      const data = await jsonFetch<{ jobs: Job[] }>("/api/jobs");
      setJobs(data.jobs || []);
    } catch {
      // Temporary polling errors are ignored.
    }
  }, []);

  // Saved WhatsApp destinations
  const refreshDestinations = useCallback(async () => {
    try {
      const data = await jsonFetch<{
        destinations: Destination[];
      }>("/api/settings/destinations");

      const items = data.destinations || [];

      setDestinations(items);

      const preferred =
        items.find((item) => item.is_default) || items[0];

      if (preferred) {
        setDestination((current) => current || preferred.wa_jid);
      }
    } catch {
      // Destination settings may not be configured yet.
    }
  }, []);

  // Initial loading and background refresh
  useEffect(() => {
    void refreshPairing();
    void refreshJobs();
    void refreshDestinations();

    const timer = window.setInterval(() => {
      void refreshPairing();
      void refreshJobs();
    }, 4000);

    return () => window.clearInterval(timer);
  }, [
    refreshPairing,
    refreshJobs,
    refreshDestinations,
  ]);

  // Available movie qualities
  const availableQualities = useMemo(() => {
    return qualities
      .map((item) => ({
        ...item,
        key: qualityKey(item.label),
      }))
      .filter(
        (
          item
        ): item is Quality & { key: string } =>
          Boolean(item.key)
      );
  }, [qualities]);

  // Search CineSubz movies
  async function searchMovies(event: FormEvent) {
    event.preventDefault();

    setError("");
    setNotice("");
    setBusy(true);

    setSelected(null);
    setQualities([]);
    setQuality("");

    try {
      const data = await jsonFetch<{ movies: Movie[] }>(
        `/api/movies/search?q=${encodeURIComponent(
          query.trim()
        )}`
      );

      setMovies(data.movies || []);

      if (!data.movies?.length) {
        setNotice("No CineSubz movie results found.");
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Search failed."
      );
    } finally {
      setBusy(false);
    }
  }

  // Load selected movie details and available qualities
  async function openMovie(movie: Movie) {
    setSelected(movie);
    setQualities([]);
    setQuality("");

    setError("");
    setBusy(true);

    try {
      const data = await jsonFetch<{
        movie: Movie;
        qualities: Quality[];
      }>(
        `/api/movies/details?url=${encodeURIComponent(
          movie.sourceUrl || movie.id
        )}`
      );

      setSelected(data.movie || movie);
      setQualities(data.qualities || []);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not load movie qualities."
      );
    } finally {
      setBusy(false);
    }
  }

  // Set default destination
  async function makeDefaultDestination(item: Destination) {
    setBusy(true);
    setError("");

    try {
      await jsonFetch("/api/settings/destinations", {
        method: "POST",
        body: JSON.stringify({
          label: item.label,
          waJid: item.wa_jid,
          isDefault: true,
        }),
      });

      await refreshDestinations();

      setNotice(
        `${item.label} is now the default destination.`
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not update destination."
      );
    } finally {
      setBusy(false);
    }
  }

  // Remove saved destination
  async function removeDestination(item: Destination) {
    if (!window.confirm(`Remove ${item.label}?`)) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      await jsonFetch(
        `/api/settings/destinations?id=${encodeURIComponent(
          item.id
        )}`,
        {
          method: "DELETE",
        }
      );

      if (destination === item.wa_jid) {
        setDestination("");
      }

      await refreshDestinations();

      setNotice("Destination removed.");
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not remove destination."
      );
    } finally {
      setBusy(false);
    }
  }

  // Queue movie delivery
  async function sendMovie() {
    if (!selected || !quality || !destination) {
      return;
    }

    const chosen = availableQualities.find(
      (item) => item.key === quality
    );

    if (!chosen) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const data = await jsonFetch<{
        jobId: string;
        needsReview?: boolean;
      }>(
        "/api/jobs",
        {
          method: "POST",
          body: JSON.stringify({
            title: selected.title,
            movieUrl: selected.sourceUrl || selected.id,
            resolverUrl: chosen.url,
            quality,
            targetJid: destination,
          }),
        }
      );

      setNotice(
        data.needsReview
          ? `Age-rated title: waiting for admin approval. Job ID: ${data.jobId}`
          : `Movie added to delivery queue. Job ID: ${data.jobId}`
      );

      await refreshJobs();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not queue movie."
      );
    } finally {
      setBusy(false);
    }
  }

  // Admin decision for an age-rated title waiting for review
  async function reviewJob(
    jobId: string,
    decision: "approve" | "reject"
  ) {
    const adminKey = window.prompt("Admin key");

    if (!adminKey) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const data = await jsonFetch<{ message?: string }>(
        "/api/jobs/review",
        {
          method: "POST",
          body: JSON.stringify({ jobId, decision, adminKey }),
        }
      );

      setNotice(data.message || "Review saved.");
      await refreshJobs();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Review failed."
      );
    } finally {
      setBusy(false);
    }
  }

  // Start QR pairing
  async function startQrPairing() {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      await jsonFetch("/api/pairing/start", {
        method: "POST",
        body: "{}",
      });

      setNotice(
        "Pairing workflow started. QR will appear here when ready."
      );

      await refreshPairing();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not start pairing."
      );
    } finally {
      setBusy(false);
    }
  }

  // Start pairing-code request
  async function startCodePairing(event: FormEvent) {
    event.preventDefault();

    setBusy(true);
    setError("");

    try {
      await jsonFetch("/api/pairing/code", {
        method: "POST",
        body: JSON.stringify({
          phoneNumber: phone,
        }),
      });

      setNotice(
        "Pairing code request started. Keep this page open."
      );

      await refreshPairing();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not request pairing code."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="dashboard-page">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />

      {/* Header */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">J</div>

          <div>
            <p className="eyebrow">
              PRIVATE MEDIA DELIVERY CONSOLE
            </p>
            <h1>J.A.R.V.I.S.</h1>
          </div>
        </div>

        <div
          className={`connection-pill ${
            pairing.connected ? "online" : "offline"
          }`}
        >
          <span />
          {pairing.connected
            ? "WHATSAPP PAIRED"
            : "WHATSAPP NOT PAIRED"}
        </div>
      </header>

      {/* Welcome */}
      <section className="welcome">
        <div>
          <p className="eyebrow">CONTROL CENTER / 01</p>

          <h2>Your movie delivery workspace.</h2>

          <p>
            Search CineSubz, select a quality, choose a
            WhatsApp destination, and track delivery from
            one place.
          </p>
        </div>

        <div className="welcome-mark">
          J<span>•</span>
        </div>
      </section>

      {/* Notifications */}
      {(notice || error) && (
        <div
          className={`notice ${
            error ? "error" : "success"
          }`}
        >
          {error || notice}
        </div>
      )}

      {/* WhatsApp Pairing */}
      <section className="panel pairing-panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">01 / ACCOUNT LINK</p>
            <h3>WhatsApp pairing</h3>
          </div>

          <span
            className={`status-tag ${
              pairing.connected ? "good" : "muted"
            }`}
          >
            {pairing.status || "idle"}
          </span>
        </div>

        <div className="pairing-content">
          <div className="qr-stage">
            {pairing.qr_data ? (
              <QRCodeSVG
                value={pairing.qr_data}
                size={190}
                bgColor="#ffffff"
                fgColor="#06101b"
                level="M"
              />
            ) : (
              <div className="qr-placeholder">
                {pairing.connected ? "✓" : "QR"}

                <small>
                  {pairing.connected
                    ? "LINKED"
                    : "QR WILL APPEAR HERE"}
                </small>
              </div>
            )}
          </div>

          <div className="pairing-actions">
            <p>
              {pairing.connected
                ? `Paired account: ${
                    pairing.account_jid ||
                    "WhatsApp account"
                  }`
                : "Link your WhatsApp account once. The encrypted session is stored in Supabase for future delivery runs."}
            </p>

            <button
              className="primary-button"
              onClick={startQrPairing}
              disabled={busy}
            >
              {pairing.connected
                ? "Reconnect / re-pair WhatsApp"
                : "Generate pairing QR"}
            </button>

            <form
              onSubmit={startCodePairing}
              className="inline-form"
            >
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Phone number with country code"
                inputMode="numeric"
              />

              <button
                className="secondary-button"
                disabled={busy || !phone.trim()}
              >
                Request code
              </button>
            </form>

            {pairing.pairing_code && (
              <div className="pairing-code">
                {pairing.pairing_code}
              </div>
            )}

            {pairing.error_message && (
              <p className="inline-error">
                {pairing.error_message}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Main content */}
      <div className="main-grid">
        {/* Movie Search */}
        <section className="panel movie-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">
                02 / CINESUBZ LIBRARY
              </p>
              <h3>Find a movie</h3>
            </div>

            <span className="muted-label">
              MOVIES ONLY
            </span>
          </div>

          <form
            className="search-form"
            onSubmit={searchMovies}
          >
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Movie name or IMDb ID (tt...)"
            />

            <button
              className="primary-button"
              disabled={busy || query.trim().length < 2}
            >
              {busy ? "Please wait…" : "Search"}
            </button>
          </form>

          {/* Search results */}
          {movies.length > 0 && (
            <div className="movie-results">
              {movies.map((movie) => (
                <button
                  key={movie.id}
                  className={`movie-result ${
                    selected?.id === movie.id
                      ? "selected"
                      : ""
                  }`}
                  onClick={() => void openMovie(movie)}
                >
                  <div className="poster">
                    {movie.posterUrl ? (
                      <img src={movie.posterUrl} alt="" />
                    ) : (
                      <span>J</span>
                    )}
                  </div>

                  <div className="movie-copy">
                    <strong>{movie.title}</strong>

                    <small>
                      {movie.year || "Year unavailable"}
                      {movie.rating
                        ? ` · ★ ${movie.rating}`
                        : ""}
                    </small>

                    <span>View qualities</span>
                  </div>

                  <b>›</b>
                </button>
              ))}
            </div>
          )}

          {/* Selected movie */}
          {selected && (
            <div className="selected-movie">
              <div className="selected-title">
                <div>
                  <p className="eyebrow">
                    SELECTED MOVIE
                  </p>

                  <h4>{selected.title}</h4>

                  <small className="selected-meta">
                    {selected.year || "Year unavailable"}
                    {selected.rating
                      ? ` · Rating ${selected.rating}`
                      : ""}
                    {selected.ageRating
                      ? ` · ${selected.ageRating}`
                      : ""}
                  </small>
                </div>

                <button
                  className="text-button"
                  onClick={() => {
                    setSelected(null);
                    setQualities([]);
                    setQuality("");
                  }}
                >
                  Clear
                </button>
              </div>

              {selected.overview && (
                <p className="movie-overview">
                  {selected.overview}
                </p>
              )}

              {/* Quality selection */}
              <div className="quality-grid">
                {["360p", "480p", "720p", "1080p"].map(
                  (item) => {
                    const available =
                      availableQualities.some(
                        (option) => option.key === item
                      );

                    return (
                      <button
                        key={item}
                        className={`quality-option ${
                          quality === item ? "active" : ""
                        }`}
                        disabled={!available}
                        onClick={() => setQuality(item)}
                      >
                        {item}

                        <small>
                          {available
                            ? "Available"
                            : "Unavailable"}
                        </small>
                      </button>
                    );
                  }
                )}
              </div>

              {/* Destination selection */}
              <label className="field-label">
                DELIVERY DESTINATION
              </label>

              <select
                value={destination}
                onChange={(e) =>
                  setDestination(e.target.value)
                }
              >
                <option value="">
                  Choose a WhatsApp chat or group
                </option>

                {destinations.map((item) => (
                  <option
                    key={item.id}
                    value={item.wa_jid}
                  >
                    {item.label}
                    {item.is_default ? " · Default" : ""}
                  </option>
                ))}
              </select>

              <button
                className="primary-button full-button"
                onClick={sendMovie}
                disabled={
                  busy ||
                  !quality ||
                  !destination ||
                  !availableQualities.some(
                    (option) => option.key === quality
                  )
                }
              >
                Confirm & send to WhatsApp
              </button>
            </div>
          )}
        </section>

        {/* WhatsApp Destinations */}
        <section className="panel destinations-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">
                03 / DELIVERY TARGETS
              </p>
              <h3>Destinations</h3>
            </div>
          </div>

          <p className="panel-hint">
            Sync your WhatsApp chats and groups, select a
            destination, and save it for future deliveries.
          </p>

          {/* Chat directory selector */}
          <ChatSelector
            busy={busy}
            onSaved={() => {
              void refreshDestinations();
              setError("");
              setNotice("WhatsApp destination saved.");
            }}
          />

          {/* Saved destinations */}
          <div className="destination-list">
            {destinations.map((item) => (
              <div
                className="destination-item"
                key={item.id}
              >
                <div>
                  <strong>{item.label}</strong>
                  <small>{item.wa_jid}</small>
                </div>

                <div className="destination-actions">
                  {item.is_default ? (
                    <span className="status-tag good">
                      DEFAULT
                    </span>
                  ) : (
                    <button
                      className="text-button"
                      onClick={() =>
                        void makeDefaultDestination(item)
                      }
                      disabled={busy}
                    >
                      Set default
                    </button>
                  )}

                  <button
                    className="text-button danger-text"
                    onClick={() =>
                      void removeDestination(item)
                    }
                    disabled={busy}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}

            {destinations.length === 0 && (
              <div className="empty-state">
                No saved WhatsApp destinations yet.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Delivery History */}
      <section className="panel history-panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">
              04 / WORKFLOW ACTIVITY
            </p>
            <h3>Delivery history</h3>
          </div>

          <button
            className="text-button"
            onClick={() => void refreshJobs()}
          >
            Refresh
          </button>
        </div>

        {jobs.length === 0 ? (
          <div className="empty-state">
            No movie delivery jobs yet.
          </div>
        ) : (
          <div className="job-list">
            {jobs.map((job) => (
              <div
                className="job-row"
                key={job.job_id}
              >
                <div className="job-main">
                  <strong>{job.title}</strong>

                  <small>
                    {job.quality} · {job.wa_jid} ·{" "}
                    {new Date(
                      job.created_at
                    ).toLocaleString()}
                  </small>

                  <div className="progress-track">
                    <span
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(0, job.progress || 0)
                        )}%`,
                      }}
                    />
                  </div>

                  <small>
                    {job.progress_message || job.status}
                  </small>

                  {job.error_message && (
                    <small className="inline-error">
                      {job.error_message}
                    </small>
                  )}
                </div>

                {job.status === "pending_review" && (
                  <div className="review-actions">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        reviewJob(job.job_id, "approve")
                      }
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        reviewJob(job.job_id, "reject")
                      }
                    >
                      Reject
                    </button>
                  </div>
                )}

                <span
                  className={`job-status ${job.status}`}
                >
                  {job.status === "pending_review"
                    ? "needs approval"
                    : job.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <footer>
        J.A.R.V.I.S. · PRIVATE WORKSPACE · SESSION DATA
        ENCRYPTED AT REST
      </footer>
    </main>
  );
}
