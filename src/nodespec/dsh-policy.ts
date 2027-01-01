// ADR-025：仅接受核对过的上游发布，不能按 minor 放行未知预发布版。
export const verifiedDsh = /^0\.(?:2\.2-rc\.[2-5]|3\.0-rc\.[1-5]|4\.0-rc\.[12])$/;

export const DSH_INSTALL = 'npm install -g @deepseek-ai/dsh@0.4.0-rc.2';

export function dshUpgrade(version: string | null): string {
  return `dsh ${version ?? '版本未知'} 未通过宿主或 Zod 依赖检查。请运行 ${DSH_INSTALL}，再用 lura doctor 检查 PATH 中的版本`;
}
