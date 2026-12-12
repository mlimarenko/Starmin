import type { ReactNode } from 'react'

import { BrandLogo } from '@/components/branding-provider'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'

export function SignInLayout({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-muted/40 p-4 sm:p-6">
      <Card className="w-full min-w-0 max-w-sm px-[min(1.5rem,5vw)] wrap-anywhere">
        <CardHeader className="grid-cols-1 px-0">
          <div className="mb-2 text-lg font-semibold">
            <BrandLogo />
          </div>
          <h1 className="text-2xl leading-8 font-semibold">{title}</h1>
          <CardDescription className="hyphens-auto">{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 px-0">{children}</CardContent>
      </Card>
    </main>
  )
}
