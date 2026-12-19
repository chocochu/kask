import {
  CodeBlock,
  CodeBlockTab,
  CodeBlockTabs,
  CodeBlockTabsList,
  CodeBlockTabsTrigger,
  Pre,
} from "fumadocs-ui/components/codeblock";

import { installCommands, packageManagers } from "./content";

export function InstallBox() {
  return (
    <CodeBlockTabs defaultValue="npm" groupId="pkg-manager" persist className="my-0">
      <CodeBlockTabsList>
        {packageManagers.map((manager) => (
          <CodeBlockTabsTrigger key={manager} value={manager}>
            {manager}
          </CodeBlockTabsTrigger>
        ))}
      </CodeBlockTabsList>
      {packageManagers.map((manager) => (
        <CodeBlockTab key={manager} value={manager}>
          <CodeBlock>
            <Pre>
              <code>
                <span className="line">{installCommands[manager]}</span>
              </code>
            </Pre>
          </CodeBlock>
        </CodeBlockTab>
      ))}
    </CodeBlockTabs>
  );
}
