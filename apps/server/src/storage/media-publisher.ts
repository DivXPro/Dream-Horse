export type MediaPublisher = {
  publish(media: { mimeType: string; data: Buffer }, signal?: AbortSignal): Promise<string>
}
