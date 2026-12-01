'use client'
import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BUTTON, fromAnchor, loadAnchor, vTop, type Pos } from '@/lib/chat-anchor'
import { OPEN_CHAT_EVENT } from '@/lib/chat-events'

const loadChat = () => import('./chat-widget')
const Chat = dynamic(loadChat, { ssr: false })

// No chat on sign-in, or on the scan screens, where it would cover the camera and slow the page down.
const HIDDEN_ON = ['/sign-in', '/sign-up', '/sso-callback', '/dashboard/scan', '/dashboard/eye-check']

// The chat code (and its animated button) loads only when someone opens it. Until then a light button sits where
// the chat button will be.
export function ChatWidget() {
    const pathname = usePathname()
    const [wanted, setWanted] = useState<{ question?: string } | null>(null)
    const [pos, setPos] = useState<Pos | null>(null)

    useEffect(() => {
        if (wanted) return
        const place = () => setPos(fromAnchor(loadAnchor()))
        place()
        const onOpen = (e: Event) => setWanted({ question: (e as CustomEvent<{ question?: string }>).detail?.question })
        window.addEventListener(OPEN_CHAT_EVENT, onOpen)
        window.addEventListener('resize', place)
        return () => {
            window.removeEventListener(OPEN_CHAT_EVENT, onOpen)
            window.removeEventListener('resize', place)
        }
    }, [wanted])

    if (HIDDEN_ON.some((p) => pathname.startsWith(p))) return null
    if (wanted) return <Chat initialOpen initialQuestion={wanted.question} />
    if (!pos) return null
    return (
        <button
            type="button"
            onClick={() => setWanted({})}
            onPointerEnter={() => void loadChat()}
            onFocus={() => void loadChat()}
            aria-label="Ask about Iris"
            title="Ask about Iris"
            style={{ left: pos.x, top: pos.y + vTop(), width: BUTTON, height: BUTTON }}
            className="fixed z-40 flex items-center justify-center rounded-[1.1rem] bg-foreground text-background shadow-[0_10px_18px_rgba(0,0,0,0.25)] transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-95"
        >
            <MessageCircle aria-hidden className="size-6" />
        </button>
    )
}
