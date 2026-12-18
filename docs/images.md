# Uploads and original image retrieval

[Everwick](../README.md) · [中文](images.zh-CN.md)

## Design and data flow

```text
Upload → validate → commit original and turn together on success
                        ├─ recent window → high detail + text
                        └─ older history → archive marker
Tool call → catalog → scoped handle → verified read → answer only
```

Separate retention from transmission. Keep `{room, id, seq, active, text, hasImage}` per turn and `{mime, bytes, sha256}` keyed by an immutable turn ID in a single-owner store. A replacement gets a new ID so an old handle never resolves to a new photo.

Require `photos` on both the host and the current request. Otherwise hide the tool, omit historical pixels and reject a new upload. With permission, include originals from the recent window. The catalog can list them, but a tool cannot attach the same source twice.

### Core algorithm (pseudocode)

```text
attached = image_ids_in_last_N_active_pairs_sent_this_turn()
require exact_arguments(op, handle) and photo_calls_this_turn <= 6
on list(cursor):
    rows = latest_four_image_turns_before(cursor, room, excluding_replaced_id)
    items = make_random_handles(rows[0:3], scoped_to_attempt)
    next = random_cursor_for(rows[2].seq) if count(rows) == 4 else null
    return items, next
on read(handle):
    row = resolve_in_this_attempt(handle)
    require unused_read and row.id not in attached and valid_size(row)
    mark_read_used()
    reserve(3200, 4 * ceil(row.size / 3) + 512)
    recheck_current(row)
    bytes = read_active_original(row.id)
    require length(bytes) == row.size and SHA256(bytes) == row.version
    recheck_current(row)
    append(provider_output, function_call_output(call_id, high_detail_image(bytes)))
    require continuation_fits and full_request_fits
    recheck_sources_and_grants()
    request_answer_with_tools_disabled()
```

## Uploading one photo

Enable `photos: true` in the configuration and in each authorized `POST /chat` body. For a local PNG, serialize the following object as JSON. Use a new request ID for each new turn.

```js
import {readFileSync} from 'node:fs'
const body = {
  room: 'main', id: 'client_photo_0001', question: 'What does the sign say?',
  photos: true,
  photo: 'data:image/png;base64,' + readFileSync('./sign.png').toString('base64')
}
```

The API accepts one PNG, JPEG or WebP data URI per message, up to 20 MiB decoded and 29 MiB for the entire HTTP body. The [host](../host/chat.mjs) checks base64 and signatures. It does not validate pixel safety. Use trusted images. An edit replaces the latest turn, so include the photo again if you want it in the replacement.

## Reading an earlier image

Set `photos: true` on a later turn without attaching another image. This authorizes the recent window and the `photo_history` tool. `imageWindow` counts prior turns, including text-only turns. The default is 2 and the range is 1–6. Older images leave an archive marker. A change in visible images can affect [cache reuse](cache.md).

The model can request a catalog and then an original. These are tool arguments, not HTTP endpoints.

```json
{"op":"list","handle":null}
```

```json
{"op":"read","handle":"<handle from items>"}
```

The catalog lists up to three groups from active history in this room, newest first. Pass `next` as the next list handle. Read handles are local to the current turn. The [reader](../hearth/photo.mjs) rechecks the source and hash, rejects already attached originals and allows one original followed by an answer-only continuation. Leave enough requests in `maxCalls` for both listing and reading.

The host estimates 3,200 input tokens per image and requests high detail. `imageTokens` gates retrieval, `photoBytes` limits the encoded continuation and `wireLimit` limits the entire model request (64 MiB by default). Base64 expands the payload. Check both wire size and token capacity. Actual usage depends on the provider.

## Acceptance examples

- Return only `{handle,date,position}` entries and a cursor. Use the third group's sequence as the exclusive bound so the fourth remains visible. Recheck room, sequence, position, size, hash and permission around the read. Revalidate catalog snapshots and sources before sending and saving. Preserve provider reasoning items and match exactly one call ID.
- A 20 MiB image alone expands to 27,962,028 encoded bytes. Check actual JSON bytes against the wire limits. Default `photoBytes = 4 × ceil(20 MiB / 3) + 128 KiB`. For token estimation, blank image URLs before tokenizing, then add 3,200 per image to avoid counting Base64 as text.
- With two recent text-only turns and the default window, an earlier photo leaves only a marker. Listing, reading and answering require at least three model calls. The default `maxCalls=4` reserves the last call for an answer. The photo tool also caps calls at six. Reject handles from a previous turn, a replaced image or a wire overflow.
