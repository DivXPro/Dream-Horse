"use client"

import * as React from "react"
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"
function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  children,
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const indicatorRef = React.useRef<HTMLSpanElement | null>(null)

  // tabs sliding:default 变体下高亮 pill 随选中 tab 滑动。
  // 直接改 style 不走 state,避免每次渲染 setState 循环;每次渲染后重测
  // (value 变化会切换 data-active),ResizeObserver 兜住字体加载/容器 resize。
  React.useLayoutEffect(() => {
    if (variant !== "default") return
    const list = listRef.current
    const indicator = indicatorRef.current
    if (!list || !indicator) return
    const update = () => {
      const active = list.querySelector<HTMLElement>("[data-active]")
      indicator.style.opacity = active ? "1" : "0"
      if (!active) return
      const pad = Number.parseFloat(getComputedStyle(list).paddingTop) || 0
      indicator.style.top = `${pad}px`
      indicator.style.bottom = `${pad}px`
      indicator.style.width = `${active.offsetWidth}px`
      indicator.style.transform = `translateX(${active.offsetLeft}px)`
    }
    update()
    // data-active 切换由 Base UI 内部 context 驱动,TabsList 自身不重渲染,
    // 靠 MutationObserver 感知;ResizeObserver 兜住字体加载/容器 resize。
    const mutations = new MutationObserver(update)
    mutations.observe(list, {
      attributes: true,
      attributeFilter: ["data-active"],
      childList: true,
      subtree: true,
    })
    // jsdom 无 ResizeObserver:MutationObserver 已够测试环境。
    if (typeof ResizeObserver === "undefined") return () => mutations.disconnect()
    const observer = new ResizeObserver(update)
    observer.observe(list)
    for (const tab of list.querySelectorAll("[role='tab']")) observer.observe(tab)
    return () => {
      mutations.disconnect()
      observer.disconnect()
    }
  })

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), "relative", className)}
      {...props}
    >
      {variant === "default" && (
        <span
          ref={indicatorRef}
          aria-hidden
          className="absolute left-0 w-0 rounded-md bg-background opacity-0 shadow-sm transition-[transform,width,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]"
        />
      )}
      {children}
    </TabsPrimitive.List>
  )
}

function TabsTrigger({ className, accent, ...props }: TabsPrimitive.Tab.Props & { accent?: boolean }) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground group-data-[variant=line]/tabs-list:data-active:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:text-foreground dark:data-active:text-foreground",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity after:duration-250 after:ease-[cubic-bezier(0.22,1,0.36,1)] group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
        accent && "data-active:text-accent-ink data-active:hover:text-accent-ink dark:data-active:text-accent-ink dark:data-active:hover:text-accent-ink group-data-[variant=line]/tabs-list:after:bg-accent-ink",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
