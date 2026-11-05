import type * as React from "react"
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Toaster as Sonner, type ToasterProps } from "sonner"

/**
 * Toast MaintAI: pill nền ink, chữ trắng, đáy giữa màn hình.
 * Gọi bằng `toast.success(...)` / `toast.error(...)` từ "sonner". Chỉ mount <Toaster /> một lần ở App.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="light"
      position="bottom-center"
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4.5 text-primary" />,
        info: <InfoIcon className="size-4.5 text-primary" />,
        warning: <TriangleAlertIcon className="size-4.5 text-machine-degraded" />,
        error: <OctagonXIcon className="size-4.5 text-machine-abnormal" />,
        loading: <Loader2Icon className="size-4.5 animate-spin" />,
      }}
      toastOptions={{ classNames: { toast: "!rounded-full !px-4.5 !py-3 !text-[13px] !shadow-overlay" } }}
      style={
        {
          "--normal-bg": "var(--foreground)",
          "--normal-text": "var(--background)",
          "--normal-border": "var(--foreground)",
          "--border-radius": "9999px",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
