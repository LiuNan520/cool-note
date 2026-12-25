import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import { Folder, FolderOpen, Workflow, X } from 'lucide-react'

export function Tool({ label, children, className = '', ...props }: ComponentProps<'button'> & {label: string}) {
  return <button type="button" className={'tool ' + className} aria-label={label} title={label} {...props}>{children}</button>
}

export function Kind({ kind, expanded }: { kind: string, expanded?: boolean }) {
  if (kind === 'folder') return expanded ? <FolderOpen/> : <Folder/>
  if (kind === 'map') return <Workflow/>
  return <span className={'file-mark ' + kind} aria-hidden>{kind === 'txt' ? 'TXT' : kind === 'md' ? 'M↓' : 'W'}</span>
}

export function Dialog({ title, children, close, className = '' }: {
  title: string, children: ReactNode, close?: () => void, className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const input = dialog.querySelector<HTMLInputElement>('input:not([readonly]):not([type=checkbox])')
    input?.focus()
    input?.select()
    return () => dialog.close()
  }, [])
  return createPortal(<dialog ref={ref} aria-labelledby={id} className={'dialog ' + className}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close?.() }}>
    <header><h2 id={id}>{title}</h2>{close && <Tool label="关闭对话框" onClick={close}><X/></Tool>}</header>
    {children}
  </dialog>, document.body)
}

export type Point = { x: number; y: number }
export function below(node: Element): Point {
  const box = node.getBoundingClientRect()
  return { x: box.left, y: box.bottom + 4 }
}

export function Popup({ point, close, children }: { point: Point; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState(point)
  useLayoutEffect(() => {
    const menu = ref.current!
    setPos({ x: Math.max(5, Math.min(point.x, innerWidth - menu.offsetWidth - 6)),
      y: Math.max(5, Math.min(point.y, innerHeight - menu.offsetHeight - 6)) })
    menu.querySelector('button:enabled')?.scrollIntoView({ block: 'nearest' })
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [point])
  useEffect(() => {
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close() }
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', outside)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('blur', outside)
    }
  }, [close])
  return createPortal(<div className="popup" role="menu" ref={ref} style={{ left: pos.x, top: pos.y }}
    onKeyDown={e => {
      if (e.key === 'Escape' || e.key === 'Tab') { close(); return }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
      items.at((items.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1)) % items.length)?.focus()
    }} onClick={e => { if ((e.target as HTMLElement).closest('button:enabled')) close() }}>
    {children}
  </div>, document.body)
}
