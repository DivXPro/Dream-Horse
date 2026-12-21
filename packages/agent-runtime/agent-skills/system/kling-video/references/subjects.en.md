# Kling subjects and voices

## Subject registration

- Create: `POST /v1/general/advanced-custom-elements`, returns a `task_id`.
- Poll: `GET /v1/general/advanced-custom-elements/{taskId}`; on success read `task_result.elements[0].element_id`.
- Image subjects: `element_image_list.frontal_image` + `refer_images[]`, 2–4 images total.
- Video subjects: `reference_type = video_refer` + `element_video_list.refer_videos[]`.

## Voices

- Create: `POST /v1/general/custom-voices`, returns a `task_id`.
- Poll: `GET /v1/general/custom-voices/{taskId}`; on success read `task_result.voices[0].voice_id`.
- Only succeeded default voices may be auto-bound; this phase never auto-creates voices.

## DreamHorse rules

- Saving characters/looks/images never registers a subject; the first shoot registers by content fingerprint.
- The fingerprint contains only identity/look images and their order — not names, bios, occupations or voices.
- A provider key, region or endpoint change invalidates old subjects; the new fingerprint registers automatically.
- Failures enter a cooldown; manual retry or the next generation tries again after it expires.
