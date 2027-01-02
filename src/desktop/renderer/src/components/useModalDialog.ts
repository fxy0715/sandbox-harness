import { useEffect, useRef } from 'react'

/** Opens a native <dialog> as a modal on mount and selects its first input. */
export function useModalDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector('input')?.select()
    return () => element.close()
  }, [])

  return dialog
}
