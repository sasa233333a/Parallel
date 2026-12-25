import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Plus, ChevronRight, ChevronLeft, Palette } from 'lucide-react'
import type { Category, Entry, Label } from './model.ts'
import { key, labelId } from './model.ts'
import { useDesk } from './workspace.ts'
import { errorMessage } from './sync.ts'
import { palette, validTitle } from './labels.ts'
import { Sheet } from './Sheet.tsx'
import './Labels.css'

type Selection = { cat: Category; select: (value: Category) => void }
export function CategoryPicker({ cat, select }: Selection) {
  const { labels } = useDesk()
  const [visible, setVisible] = useState(false)
  const current = labels.get(cat)
  return (
    <>
      <button
        type="button"
        className="line label-link choose-tag"
        data-cat={cat}
        style={labels.style(cat)}
        onClick={() => setVisible(true)}
      >
        <span>标签</span>
        <i className="tag-dot" />
        <b>{current.title}</b>
        <ChevronRight />
      </button>
      {visible &&
        createPortal(
          <LabelSheet close={() => setVisible(false)} choice={{ cat, select }} />,
          document.body,
        )}
    </>
  )
}

type Draft = { value: Label; source?: Entry<Label>; creating: boolean }
export function LabelSheet({ close, choice }: { close: () => void; choice?: Selection }) {
  const { labels, me, commit, other } = useDesk()
  const [editing, setEdit] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [manage, showManager] = useState(!choice)
  const archived = labels.all.filter((l) => l.archived)
  const update = (change: Partial<Label>) => {
    if (editing) setEdit({ ...editing, value: { ...editing.value, ...change } })
    setError('')
  }
  const back = () => {
    if (busy) return
    setError('')
    if (editing) setEdit(null)
    else if (manage && choice) showManager(false)
    else close()
  }
  const pick = (cat: Category) => {
    choice?.select(cat)
    close()
  }
  function create() {
    setEdit({
      creating: true,
      value: {
        kind: 'label',
        cat: key('tag') as Category,
        title: '',
        color: palette[labels.all.length % palette.length],
        archived: false,
      },
    })
  }
  async function save(archive?: boolean) {
    if (!editing || busy) return
    const v = editing.value
    const value = { ...v, title: v.title.trim(), archived: archive ?? v.archived }
    if (!validTitle(value.title)) {
      setError('标签名称请填写 1 至 24 个字')
      return
    }
    if (
      labels.all.some(
        (l) => l.cat !== v.cat && l.title.trim().toLocaleLowerCase() === value.title.toLocaleLowerCase(),
      )
    ) {
      setError('已有同名标签，请换个名称或恢复已归档的标签')
      return
    }
    if (value.archived && !v.archived && labels.active.length <= 1) {
      setError('请至少保留一个可用标签')
      return
    }
    setBusy(true)
    try {
      await commit(labelId(me, value.cat), value, editing.source)
      setEdit(null)
      setError('')
      if (editing.creating && choice) pick(value.cat)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  function row(v: Label) {
    const selected = choice?.cat === v.cat
    return (
      <button
        key={v.cat}
        type="button"
        className="line label-row"
        data-cat={v.cat}
        style={labels.style(v.cat)}
        aria-pressed={manage ? undefined : selected}
        onClick={() =>
          manage ? setEdit({ value: v, source: labels.source(v.cat), creating: false }) : pick(v.cat)
        }
      >
        <i className="tag-dot" />
        <b>{v.title}</b>
        {manage ? <ChevronRight /> : selected ? <Check /> : null}
      </button>
    )
  }
  const v = editing?.value
  return (
    <Sheet
      title={
        editing
          ? editing.creating ? '新建标签' : '编辑标签'
          : manage ? (other ? '管理共享标签' : '管理标签') : '选择标签'
      }
      close={close}
    >
      {editing && v ? (
        <form
          className="form-stack label-form"
          onSubmit={(e) => {
            e.preventDefault()
            e.stopPropagation()
            void save()
          }}
        >
          <label className="field">
            名称
            <input
              autoFocus={editing.creating}
              aria-label="标签名称"
              placeholder="如「阅读」"
              value={v.title}
              onChange={(e) => update({ title: e.target.value })}
            />
          </label>
          <div className="field">
            <h3>颜色</h3>
            <div className="swatches">
              {palette.map((color, i) => (
                <button
                  key={color}
                  type="button"
                  aria-label={
                    [
                      '蓝色',
                      '绿色',
                      '橙色',
                      '红色',
                      '紫色',
                      '粉色',
                      '青色',
                      '棕色',
                      '灰色',
                      '紫红色',
                      '橄榄色',
                      '松绿色',
                    ][i]
                  }
                  aria-pressed={v.color === color}
                  onClick={() => update({ color })}
                >
                  <i style={{ background: color }}>{v.color === color && <Check />}</i>
                </button>
              ))}
            </div>
            <label className="custom-color line">
              <Palette />
              自定颜色
              <span>
                {v.color.toUpperCase()}
                <input
                  aria-label="自定颜色"
                  type="color"
                  value={v.color}
                  onChange={(e) => update({ color: e.target.value })}
                />
              </span>
            </label>
          </div>
          {other && <small>此标签由你和搭档共同使用，修改会同步给对方。</small>}
          {error && (
            <p className="failure" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button type="button" disabled={busy} className="secondary" onClick={back}>
              取消
            </button>
            <button type="submit" className="primary" disabled={busy || !v.title.trim()}>
              完成
            </button>
          </div>
          {!editing.creating && (
            <div className="field tag-archive">
              <button
                type="button"
                disabled={busy || (!v.archived && labels.active.length === 1)}
                onClick={() => void save(!v.archived)}
                className="text-button"
              >
                {v.archived ? '恢复标签' : '归档标签'}
              </button>
              {!v.archived && (
                <small>
                  {labels.active.length === 1
                    ? '至少保留一个可用标签'
                    : '归档后，已有日程和统计会保留这个标签。'}
                </small>
              )}
            </div>
          )}
        </form>
      ) : (
        <div className="form-stack">
          <div className="group">
            {choice && manage && (
              <button type="button" className="line tag-action" onClick={back}>
                <ChevronLeft />
                选择标签
              </button>
            )}
            <button className="line tag-action" type="button" onClick={create}>
              <Plus />
              新建标签
            </button>
            {labels.active.map(row)}
            {!manage && (
              <button type="button" className="line tag-action manage" onClick={() => showManager(true)}>
                管理标签
                <ChevronRight />
              </button>
            )}
          </div>
          {manage && archived.length > 0 && (
            <div className="group">
              <h3>已归档</h3>
              {archived.map(row)}
            </div>
          )}
        </div>
      )}
    </Sheet>
  )
}
export function LabelSidebar() {
  const { filters, filterBy, labels, open, view, me } = useDesk()
  return (
    <section className="label-sidebar" aria-label="按标签查看">
      <div className="row panel-title">
        <h2>标签</h2>
        <button
          type="button"
          className="text-button"
          onClick={() => open({ type: 'labels' })}
          aria-label="管理标签"
        >
          编辑
        </button>
      </div>
      <div className="label-list">
        {filters.choices.map((l) => (
          <button
            type="button"
            className="sidebar-tag"
            key={l.id}
            data-cat={l.cat}
            style={labels.style(l.cat, l.owner)}
            aria-pressed={l.id === filters.active?.id}
            title={'只看' + l.title}
            onClick={() => filterBy(l.id === filters.active?.id ? '' : l.id)}
          >
            <i className="tag-dot" />
            <span>{l.title}</span>
            {l.owner !== me ? (
              <small>{view.session?.partner?.displayName || '搭档'}</small>
            ) : l.archived ? (
              <small>已归档</small>
            ) : null}
            {l.id === filters.active?.id && <Check />}
          </button>
        ))}
      </div>
    </section>
  )
}
