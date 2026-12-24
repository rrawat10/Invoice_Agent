// Adapted from the shadcn/ui Resizable registry. MIT notice in docs/shadcn-ui-license.txt.
import { DotsSixVerticalIcon as GripVertical } from '@phosphor-icons/react'
import * as ResizablePrimitive from 'react-resizable-panels'
import { cn } from './primitives'

export function ResizablePanelGroup({ className, ...props }: ResizablePrimitive.GroupProps) {
  return <ResizablePrimitive.Group
    data-slot="resizable-panel-group"
    orientation="horizontal"
    className={cn('w-full', className)}
    {...props}
  />
}

export function ResizablePanel(props: ResizablePrimitive.PanelProps) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />
}

export function ResizableHandle({ className, ...props }: ResizablePrimitive.SeparatorProps) {
  return <ResizablePrimitive.Separator
    data-slot="resizable-handle"
    aria-label="Resize review detail panel"
    className={cn('resize-handle', className)}
    {...props}
  >
    <GripVertical size={13} aria-hidden="true" />
  </ResizablePrimitive.Separator>
}
