# Main App patch — WhatsApp Chat Selector

This is a patch set, not a full replacement of the existing repository.

## Included
- `supabase/migrations/202612110001_jarvis_chat_directory.sql`
- `pairing-web/app/api/chats/route.ts`
- `pairing-web/components/ChatSelector.tsx`

## Apply
1. Copy the migration into the Main App repository.
2. Run the migration once in Supabase SQL Editor.
3. Copy the API route and component into the exact paths shown.
4. In `pairing-web/app/page.tsx`, add:
   `import ChatSelector from "../components/ChatSelector";`
5. In the Destinations panel, replace the old manual JID-entry form with:
   `<ChatSelector onSaved={() => { void refreshDestinations(); }} busy={busy} />`
   Keep the existing saved destination list and destination dropdown.
6. Remove the old `newLabel`, `newJid`, and `addDestination` state/handler if no longer used.
7. Keep existing server-only `WORKER_GITHUB_TOKEN`, `WORKER_REPOSITORY`, and `WORKER_BRANCH` settings.

IMPORTANT: The selector API requires the Worker workflow and chat-sync worker files in the Worker patch. Do not deploy only the Main App patch.
