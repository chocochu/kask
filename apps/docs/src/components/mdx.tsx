import defaultMdxComponents from "fumadocs-ui/mdx";
import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { File, Files, Folder } from "fumadocs-ui/components/files";
import { ImageZoom } from "fumadocs-ui/components/image-zoom";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { TypeTable } from "fumadocs-ui/components/type-table";
import type { MDXComponents } from "mdx/types";
import { AgentIcon, AgentLabel } from "./agent-icons";
import { No, Partial, Yes } from "./comparison-icons";
import { CopyPrompt } from "./copy-prompt";
import {
  ArchitectureDiagram,
  BeforeAfterDiagram,
  McpBoundaryDiagram,
  ProjectionModesDiagram,
} from "./diagrams";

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
