import type { ReactNode } from 'react'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '../ui/resizable'

export function SplitWorkspace({ list, inspector, resizeLabel, listSize, listMin, detailMin }: {
  list: ReactNode
  inspector?: ReactNode
  resizeLabel: string
  listSize: string
  listMin: string
  detailMin: string
}) {
  return <ResizablePanelGroup className="operation-split" style={{ height: '100%' }}>
    <ResizablePanel id="list" defaultSize={listSize} minSize={listMin}>{list}</ResizablePanel>
    {inspector && [
      <ResizableHandle key="resize" aria-label={resizeLabel} />,
      <ResizablePanel key="inspector" id="inspector" minSize={detailMin}>{inspector}</ResizablePanel>,
    ]}
  </ResizablePanelGroup>
}
