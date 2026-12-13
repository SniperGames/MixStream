import { maxPlaylistCoverLength } from './model'

export async function encodePlaylistCover(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024 || file.type === 'image/svg+xml') throw new Error('Unsupported image')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context || !image.naturalWidth || !image.naturalHeight) throw new Error('Image could not be decoded')
    for (const bound of [512, 384, 256]) {
      const ratio = Math.min(1, bound / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const webp = canvas.toDataURL('image/webp', 0.84)
      const cover = webp.startsWith('data:image/webp;') ? webp : canvas.toDataURL('image/jpeg', 0.84)
      if (cover.length <= maxPlaylistCoverLength) return cover
    }
    throw new Error('Image is too large')
  } finally { URL.revokeObjectURL(url) }
}
