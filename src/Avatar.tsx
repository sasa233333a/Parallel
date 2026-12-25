import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Minus, Plus, UserRound } from 'lucide-react'
import type { Person } from './model.ts'
import { errorMessage } from './sync.ts'
import { initials, useDesk } from './workspace.ts'
import { Sheet } from './Sheet.tsx'
import './Avatar.css'

export function Face({ person }: { person?: Person | null }) {
  if (!person) return <UserRound />
  return person.avatar ? (
    <img src={person.avatar} alt="" draggable={false} />
  ) : (
    initials(person.displayName)
  )
}

export function EditAvatar({ person }: { person: Person }) {
  const [open, setOpen] = useState(false)
  const label = person.avatar ? '更换头像' : '上传头像'
  return (
    <>
      <button
        type="button"
        className="edit-avatar"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <span className="avatar">
          <Face person={person} />
        </span>
        <Camera aria-hidden />
      </button>
      {open &&
        createPortal(<PhotoSheet person={person} close={() => setOpen(false)} />, document.body)}
    </>
  )
}

const origin = { x: 0.5, y: 0.5, zoom: 1 }
function constrain(photo: ImageBitmap, crop: typeof origin) {
  const side = Math.min(photo.width, photo.height) / crop.zoom
  const clamp = (pos: number, length: number) =>
    Math.min(1 - side / (2 * length), Math.max(side / (2 * length), pos))
  return {
    x: clamp(crop.x, photo.width),
    y: clamp(crop.y, photo.height),
    zoom: crop.zoom,
  }
}
function encode(canvas: HTMLCanvasElement) {
  // Never send the File, its name or its metadata. Limit the transport JPEG to 48 KiB.
  for (const quality of [0.9, 0.82, 0.72, 0.58, 0.45]) {
    const data = canvas.toDataURL('image/jpeg', quality)
    if (!data.startsWith('data:image/jpeg;base64,')) break
    const bytes = data.slice(data.indexOf(',') + 1)
    if (bytes.length <= 65536) return bytes
  }
  throw Error('avatar')
}

function PhotoSheet({ person, close }: { person: Person; close: () => void }) {
  const { planner } = useDesk()
  const input = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{
    id: number
    left: number
    top: number
    start: typeof origin
  }>(null)
  const [photo, setPhoto] = useState<ImageBitmap>()
  const [base] = useState(person.avatarId || '')
  const [crop, setCrop] = useState(origin)
  const [remove, setRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => () => photo?.close(), [photo])
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx || !photo) return
    const side = Math.min(photo.width, photo.height) / crop.zoom
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 256, 256)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(
      photo,
      crop.x * photo.width - side / 2,
      crop.y * photo.height - side / 2,
      side,
      side,
      0,
      0,
      256,
      256,
    )
  }, [crop, photo])
  async function select(file?: File) {
    if (!file || busy) return
    setError('')
    if (file.size > 24 * 1024 * 1024) return setError(errorMessage(Error('avatar_large')))
    setBusy(true)
    try {
      if (!/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(file.type)) throw Error('avatar')
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      })
      if (!mounted.current) return bitmap.close()
      setCrop(origin)
      setPhoto(bitmap)
    } catch {
      setError('无法读取照片，请试试 JPEG 或 PNG 格式。')
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    if (busy || (!remove && !canvas.current)) return
    setBusy(true)
    setError('')
    try {
      await planner.setAvatar(remove ? null : encode(canvas.current!), base)
      close()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet
      title={remove ? '移除头像？' : photo ? '调整头像' : '我的头像'}
      close={() => {
        if (!busy) close()
      }}
    >
      <div className="form-stack photo-form">
        <input
          type="file"
          ref={input}
          aria-label="头像照片"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
          hidden
          onChange={(e) => {
            void select(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        {photo ? (
          <>
            <canvas
              ref={canvas}
              width={256}
              height={256}
              tabIndex={0}
              aria-label="拖动或按方向键调整头像位置"
              onPointerDown={(e) => {
                if (busy || !e.isPrimary || e.button !== 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                drag.current = {
                  id: e.pointerId,
                  left: e.clientX,
                  top: e.clientY,
                  start: crop,
                }
              }}
              onPointerMove={(e) => {
                const d = drag.current
                if (!d || d.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId))
                  return
                const inc =
                  Math.min(photo.width, photo.height) /
                  d.start.zoom /
                  e.currentTarget.getBoundingClientRect().width
                setCrop(
                  constrain(photo, {
                    ...d.start,
                    x: d.start.x + ((d.left - e.clientX) * inc) / photo.width,
                    y: d.start.y + ((d.top - e.clientY) * inc) / photo.height,
                  }),
                )
              }}
              onLostPointerCapture={() => {
                drag.current = null
              }}
              onKeyDown={(e) => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
                e.preventDefault()
                const step = 0.04 / crop.zoom
                setCrop(
                  constrain(photo, {
                    ...crop,
                    x: crop.x + (e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0),
                    y: crop.y + (e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0),
                  }),
                )
              }}
            />
            <div className="photo-scale">
              <Minus aria-hidden />
              <input
                type="range"
                aria-label="缩放头像"
                min="1"
                max="4"
                step="0.01"
                value={crop.zoom}
                disabled={busy}
                onChange={(e) =>
                  setCrop(constrain(photo, { ...crop, zoom: Number(e.target.value) }))
                }
              />
              <Plus aria-hidden />
            </div>
          </>
        ) : (
          <span className="avatar">
            <Face person={person} />
          </span>
        )}
        {error && (
          <p className="problem" role="alert">
            {error}
          </p>
        )}
        {remove ? (
          <div className="form-actions">
            <button className="secondary" disabled={busy} onClick={() => setRemove(false)}>
              取消
            </button>
            <button className="danger-fill" disabled={busy} onClick={() => void save()}>
              移除
            </button>
          </div>
        ) : (
          <>
            <div className="form-actions">
              <button
                className={photo ? 'secondary' : 'primary'}
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                {photo ? '重选' : '选择照片'}
              </button>
              {photo && (
                <button className="primary" disabled={busy} onClick={() => void save()}>
                  保存
                </button>
              )}
            </div>
            {!photo && person.avatar && (
              <button
                className="text-button danger"
                disabled={busy}
                onClick={() => setRemove(true)}
              >
                移除头像
              </button>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}
