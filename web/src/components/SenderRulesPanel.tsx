import type { SenderRule, UnifoldClient } from '@unifold/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { t } from '../appI18n'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { Badge, type BadgeProps } from './ui/badge'
import { Button } from './ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

export interface SenderRulesPanelProps {
  client: UnifoldClient
}

export const SENDER_RULES_QUERY_KEY = ['sender-rules'] as const

/** 分类釉色徽章：重要=琥珀、推广/其他=暖釉、账单=青花、验证码=龙泉、垃圾=钧红。 */
const TARGET_BADGES: Record<string, { variant: BadgeProps['variant']; className?: string }> = {
  important: { variant: 'warning' },
  promo: { variant: 'secondary' },
  other: { variant: 'secondary' },
  billing: { variant: 'outline', className: 'border-accent/40 bg-accent-soft text-accent' },
  otp: { variant: 'success' },
  junk: { variant: 'destructive' },
}

function TargetBadge({ target }: { target: string }) {
  const { variant, className } = TARGET_BADGES[target] ?? { variant: 'secondary' as const }
  return <Badge variant={variant} className={className}>{t(`mail.recategorize.${target}`)}</Badge>
}

export function SenderRulesPanel({ client }: SenderRulesPanelProps) {
  const queryClient = useQueryClient()
  const [confirmRule, setConfirmRule] = useState<SenderRule | null>(null)

  const rulesQuery = useQuery({
    queryKey: SENDER_RULES_QUERY_KEY,
    queryFn: () => client.listSenderRules(),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => client.deleteSenderRule(id),
    onSuccess: () => {
      setConfirmRule(null)
      void queryClient.invalidateQueries({ queryKey: SENDER_RULES_QUERY_KEY })
    },
  })

  const rules = rulesQuery.data ?? []
  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="text-base">{t('settings.senderRules.title')}</CardTitle>
        <CardDescription>{t('settings.senderRules.intro')}</CardDescription>
      </CardHeader>
      <CardContent>
        {rulesQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
        ) : rules.length === 0 ? (
          <p className="rounded-lg border border-porcelain-rim/70 bg-muted/35 px-4 py-6 text-center text-sm text-muted-foreground [box-shadow:inset_0_1px_2px_0_rgb(var(--porcelain-shadow-rgb)/0.06)]">
            {t('settings.senderRules.empty')}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-porcelain-rim/70">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('settings.senderRules.address')}</TableHead>
                  <TableHead>{t('settings.senderRules.target')}</TableHead>
                  <TableHead className="w-24 text-right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.map((rule) => (
                  <TableRow key={rule.id}>
                    <TableCell className="font-mono text-xs">{rule.from_address}</TableCell>
                    <TableCell><TargetBadge target={rule.target} /></TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                        disabled={deleteMutation.isPending}
                        onClick={() => setConfirmRule(rule)}
                      >
                        {t('settings.senderRules.delete')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <AlertDialog
        open={confirmRule !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRule(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings.senderRules.delete')}</AlertDialogTitle>
            <AlertDialogDescription>{t('settings.senderRules.deleteConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending || !confirmRule}
              onClick={() => {
                if (confirmRule) deleteMutation.mutate(confirmRule.id)
              }}
            >
              {t('settings.senderRules.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
