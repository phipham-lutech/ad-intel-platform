import { useTranslation } from "react-i18next";

import { PageHeader } from "../../components/PageHeader";

export function PlaceholderPage({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation("common");
  return <PageHeader title={t(titleKey)} />;
}
