import type { ReactNode } from 'react'
import { Quote } from 'lucide-react'
import { extractCitationTarget, type CitationTarget } from '../../lib/pageMentions'
import './AgentMarkdownLink.css'

export function AgentMarkdownLink({
  href,
  children,
  onOpenCitation,
}: {
  href?: string
  children?: ReactNode
  onOpenCitation?: (target: CitationTarget) => void
}) {
  const target = extractCitationTarget(href)
  if (target) {
    return (
      <button
        type="button"
        className="agent-citation"
        title={`定位到原文：${target.path}`}
        onClick={() => onOpenCitation?.(target)}
      >
        <Quote size={11} strokeWidth={2} />
        {children}
      </button>
    )
  }
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}
