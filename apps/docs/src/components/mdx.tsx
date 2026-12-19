import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { TypeTable as BaseTypeTable } from "fumadocs-ui/components/type-table";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";
import type { ComponentProps } from "react";

import { AgentIcon, AgentLabel } from "./agent-icons";
import { No, Partial, Yes } from "./comparison-icons";
import { CopyPrompt } from "./copy-prompt";
import {
  ArchitectureDiagram,
  BeforeAfterDiagram,
  McpBoundaryDiagram,
  ProjectionModesDiagram,
} from "./diagrams";
import { File, Files, Folder } from "./files";

function TypeTable(props: ComponentProps<typeof BaseTypeTable>) {
  return <BaseTypeTable {...props} className="[&_button>code]:text-fd-foreground" />;
}

export default {
  ...defaultMdxComponents,
  Accordion,
  Accordions,
  AgentIcon,
  AgentLabel,
  ArchitectureDiagram,
  BeforeAfterDiagram,
  CopyPrompt,
  File,
  Files,
  Folder,
  ImageZoom,
  McpBoundaryDiagram,
  No,
  Partial,
  ProjectionModesDiagram,
  Step,
  Steps,
  Tab,
  Tabs,
  TypeTable,
  Yes,
} satisfies MDXComponents;
