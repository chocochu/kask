import { HomeLayout } from "fumadocs-ui/layouts/home";
import { getPressContext, type WakuRouteProps } from "fumapress";
import type { ReactNode } from "react";

import type { app } from "../../press.config";

export default async function Layout({
  lang,
  children,
}: WakuRouteProps<typeof app> & { children: ReactNode }) {
  const layoutProps = await getPressContext<typeof app>().getLayoutProps({ lang });
  const { nav, links, githubUrl, themeSwitch, searchToggle } = layoutProps;

  return (
    <HomeLayout
      className="[--fd-layout-width:1200px]"
      nav={nav}
      links={links}
      githubUrl={githubUrl}
      themeSwitch={themeSwitch}
      searchToggle={searchToggle}
    >
      {children}
    </HomeLayout>
  );
}
