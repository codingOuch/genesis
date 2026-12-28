import { useMemo } from "react";
import { Download, FileUp } from "lucide-react";
import { downloadFile } from "./director";
import { hasPrompt, readTemplate, type VideoSettings } from "./video/providers";
import type { Graph } from "./video/comfy";

const labels = {
  prompt: "正向提示词",
  first: "首帧",
  last: "尾帧",
  video: "运镜视频",
  width: "宽度",
  height: "高度",
  seed: "随机种子",
  seconds: "时长（秒）",
  frames: "帧数（24 fps）",
  h3frames: "H3 帧数",
};
type Role = keyof typeof labels;
type Field = { node: string; key: string; title: string; roles: Role[] };
function fields(graph: Graph) {
  const list: Field[] = [];
  for (const [node, entry] of Object.entries(graph)) {
    const title = entry._meta?.title;
    for (const [key, value] of Object.entries(entry.inputs)) {
      if (typeof value !== "string" && typeof value !== "number") continue;
      if (typeof value === "string" && value.includes("{{")) continue;
      let roles: Role[] = [];
      if (typeof value === "string") {
        if (
          /^(text|prompt|positive|positive_prompt|text_[gl]|instruction|string)$/i.test(
            key,
          )
        )
          roles = ["prompt"];
        else if (
          /^(image|filename|file|image_path)$/i.test(key) &&
          /image/i.test(entry.class_type)
        )
          roles = ["first", "last"];
        else if (
          /^(file|video|filename|video_path)$/i.test(key) &&
          /video/i.test(entry.class_type)
        )
          roles = ["video"];
      } else if (/^(seed|noise_seed|random_seed)$/i.test(key)) roles = ["seed"];
      else if (/^(width|height)$/i.test(key))
        roles = [key.toLowerCase() as Role];
      else if (/^(seconds|duration)$/i.test(key)) roles = ["seconds"];
      else if (/^(frames|num_frames|length|video_length)$/i.test(key))
        roles = ["frames", "h3frames"];
      if (roles.length)
        list.push({
          node,
          key,
          title:
            node +
            " · " +
            (typeof title === "string" ? title : entry.class_type) +
            " / " +
            key,
          roles,
        });
    }
  }
  return list;
}
export function WorkflowFields({
  settings,
  disabled,
  change,
  notice,
}: {
  settings: VideoSettings;
  disabled: boolean;
  change: (s: Partial<VideoSettings>) => void;
  notice: (text: string) => void;
}) {
  const { rawGraph, template, bindings = {} } = settings;
  const slots = useMemo(() => (rawGraph ? fields(rawGraph) : []), [rawGraph]);
  function bind(index: number, role: string) {
    if (!rawGraph) return;
    const next = { ...bindings, [index]: role };
    const graph = structuredClone(rawGraph);
    slots.forEach(({ node, key }, i) => {
      if (next[i]) graph[node].inputs[key] = "{{" + next[i] + "}}";
    });
    change({ bindings: next, template: hasPrompt(graph) ? graph : undefined });
  }
  return (
    <>
      <label className="workflowFile">
        <FileUp />
        <span>{settings.workflowFile || "导入 API 工作流"}</span>
        <input
          type="file"
          accept=".json"
          aria-label="导入 API 工作流"
          disabled={disabled}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = "";
            try {
              if (file.size > 3000000) throw Error("工作流文件超过 3 MB");
              const rawGraph = readTemplate(await file.text(), true);
              change({
                rawGraph,
                workflowFile: file.name,
                bindings: {},
                template: hasPrompt(rawGraph) ? rawGraph : undefined,
              });
              notice("已导入 " + file.name);
            } catch (e) {
              change({
                template: undefined,
                rawGraph: undefined,
                bindings: {},
                workflowFile: undefined,
              });
              notice((e as Error).message);
            }
          }}
        />
      </label>
      <p>
        仅使用可信的 ComfyUI API
        JSON。可在下方选择要替换的节点字段，也可以导入已写好占位符的模板。
      </p>
      {rawGraph && (
        <>
          {slots.length > 0 && (
            <details className="mapping" open={!hasPrompt(rawGraph)}>
              <summary>绑定工作流输入 · {slots.length} 个字段</summary>
              <p>
                把正向文本节点设为「正向提示词」，其余字段默认保留原值。只上传绑定的取景素材。
              </p>
              {slots.map(({ node, key, title, roles }, i) => (
                <label key={node + "/" + key}>
                  {title}
                  <select
                    disabled={disabled}
                    aria-label={"字段 " + node + " " + key}
                    value={bindings[i] ?? ""}
                    onChange={(e) => bind(i, e.target.value)}
                  >
                    <option value="">保留原值</option>
                    {roles.map((role) => (
                      <option key={role} value={role}>
                        {labels[role]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </details>
          )}
          {!template ? (
            <p role="status">
              请先绑定正向提示词。节点不在列表时，可在原始输入字段中填入{" "}
              {"{{prompt}}"} 再导入。
            </p>
          ) : (
            <button
              className="wide"
              onClick={() =>
                downloadFile(
                  new Blob([JSON.stringify(template, null, 2)], {
                    type: "application/json",
                  }),
                  "Genesis-workflow.json",
                )
              }
            >
              <Download />
              导出工作流模板
            </button>
          )}
        </>
      )}
    </>
  );
}
