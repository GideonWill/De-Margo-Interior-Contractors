import React, { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'

/**
 * Displays the holiday Orders Closure Notice graphic in a dismissible modal
 * once the initial splash screen has finished exiting.
 */
export default function OrdersClosureNoticeModal({ open, onClose }) {
  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="closure-notice-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Orders Closure Notice"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          onClick={onClose}
          className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-4xl bg-white shadow-2xl border border-white/20 overflow-hidden"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notice"
              title="Close notice"
              className="absolute top-2.5 right-2.5 sm:top-4 sm:right-4 z-10 w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center bg-black/80 hover:bg-demargo-orange text-white shadow-lg transition-colors cursor-pointer"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <img
              src="/assets/orders-closure-notice.jpg"
              alt="Orders Closure Notice: Dear Valued Customers, please be informed that Demargo Interior Contractors will stop accepting new orders from now for the holiday season. We will resume taking orders on 10th January 2027."
              className="w-full h-auto max-h-[88vh] object-contain block select-none"
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
