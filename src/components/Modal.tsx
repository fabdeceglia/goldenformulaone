import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

interface ModalProps {
  /** Accessible name for the dialog. */
  label: string
  onClose: () => void
  children: ReactNode
  /** `wide` is for the replay, which needs a map, a tower and a transport bar. */
  size?: 'default' | 'wide'
  /**
   * Take the stylesheet height and manage scrolling inside the content instead
   * of measuring the content and scrolling the whole panel.
   */
  fill?: boolean
}

/**
 * A cream panel in a native `<dialog>`: the browser gives us the focus trap,
 * Esc handling and top-layer backdrop for free, so this stays a thin shell.
 * The caller mounts it only while something is selected, hence the open-on-mount.
 */
export function Modal({ label, onClose, children, size = 'default', fill = false }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const dialog = ref.current
    const scroll = scrollRef.current
    if (!dialog || !scroll) return
    dialog.showModal()
    // `showModal` lands focus on the close button; move it to the dialog so the
    // panel opens without a focus ring, while Tab still reaches the button.
    dialog.focus()

    // A fill dialog keeps the height the stylesheet gives it and scrolls its own
    // regions, so there is no content height to measure.
    if (fill) return () => dialog.close()

    // Dialogs mount before their data arrives, so a `fit-content` frame opens
    // short and snaps taller once the chart or replay lands. Pin the frame to
    // the content height instead and let CSS ease the difference; the stylesheet
    // gives wide dialogs a floor so the loading state is not a sliver either.
    const sync = () => {
      const border = dialog.offsetHeight - dialog.clientHeight
      dialog.style.height = `${scroll.offsetHeight + border}px`
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(scroll)

    // Closing on unmount drops the top-layer entry; the `close` event has no
    // listener, so this does not loop back into `onClose`.
    return () => {
      observer.disconnect()
      dialog.close()
    }
  }, [fill])

  return (
    <dialog
      ref={ref}
      className={`modal${size === 'wide' ? ' modal--wide' : ''}${fill ? ' modal--fill' : ''}`}
      tabIndex={-1}
      aria-label={label}
      // Esc fires `cancel`; take it over so the parent owns the open state.
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      // A click on the backdrop targets the dialog itself, not its content.
      onClick={(event) => {
        if (event.target === ref.current) onClose()
      }}
    >
      <button type="button" className="modal__close" onClick={onClose} aria-label="Close">
        ×
      </button>
      <div className="modal__scroll" ref={scrollRef}>
        {children}
      </div>
    </dialog>
  )
}
