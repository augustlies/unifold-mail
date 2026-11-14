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
import { Button } from './ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

export interface SenderRulesPanelProps {
  client: UnifoldClient
}

export const SENDER_RULES_QUERY_KEY = ['sender-rules'] as const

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
      <CardHeader>
        <CardTitle className="text-base">{t('settings.senderRules.title')}</CardTitle>
        <CardDescription>{t('settings.senderRules.intro')}</CardDescription>
      </CardHeader>
      <CardContent>
        {rulesQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
        ) : rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('settings.senderRules.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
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
                    <TableCell>{t(`mail.recategorize.${rule.target}`)}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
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
