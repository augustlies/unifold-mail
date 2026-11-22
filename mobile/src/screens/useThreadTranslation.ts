import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TranslateMessagePayload, TranslateTargetLocale, UnifoldClient } from '@unifold/shared';
import { currentMobileLocale } from '../i18n/mobileI18n';

type Request = { messageId: string; locale: TranslateTargetLocale; viewKey: string };

export function useThreadTranslation(threadId: string, latestId: string | undefined, client: UnifoldClient | null) {
  const cache = useQueryClient();
  const locale: TranslateTargetLocale = currentMobileLocale().startsWith('zh') ? 'zh-CN' : 'en-US';
  const queryKey = ['translate', latestId ?? '', locale] as const;
  const activeKey = `${threadId}:${latestId ?? ''}:${locale}`;
  const [view, setView] = useState({ key: activeKey, open: false, error: null as unknown });
  const current = view.key === activeKey;
  const query = useQuery({
    queryKey,
    queryFn: () => client && latestId ? client.translateMessage(latestId, locale) : Promise.reject(new Error('unavailable')),
    enabled: false,
    staleTime: Infinity,
  });
  const mutation = useMutation({
    mutationFn: ({ messageId, locale: requestedLocale }: Request) =>
      client ? client.translateMessage(messageId, requestedLocale) : Promise.reject(new Error('unavailable')),
    onSuccess: (data: TranslateMessagePayload, variables) => {
      const requestKey = ['translate', variables.messageId, variables.locale] as const;
      cache.setQueryData(requestKey, data);
      if (variables.viewKey === activeKey && JSON.stringify(requestKey) === JSON.stringify(queryKey)) {
        setView({ key: activeKey, open: true, error: null });
      }
    },
    onError: (error, variables) => {
      const requestKey = ['translate', variables.messageId, variables.locale] as const;
      if (variables.viewKey === activeKey && JSON.stringify(requestKey) === JSON.stringify(queryKey)) {
        setView({ key: activeKey, open: false, error });
      }
    },
  });
  const start = () => {
    if (query.data) { setView({ key: activeKey, open: true, error: null }); return; }
    setView({ key: activeKey, open: false, error: null });
    if (latestId) mutation.mutate({ messageId: latestId, locale, viewKey: activeKey });
  };
  const toggle = () => query.data && current && view.open
    ? setView({ key: activeKey, open: false, error: null })
    : start();

  return {
    cachedTranslation: query.data,
    translationOpenForCurrent: current && view.open,
    translationErrorForCurrent: current ? view.error : null,
    isPending: mutation.isPending && mutation.variables?.viewKey === activeKey,
    start,
    toggle,
  };
}
