import { Plugin } from '@opencode-ai/plugin/v2';
type Permission = {
    action: string;
    resource: string;
    effect: 'allow' | 'ask' | 'deny';
};
type RegistryAgent = {
    id: string;
    name: string;
    description: string;
    mode: 'subagent';
    hidden: boolean;
    color: 'primary' | 'secondary' | 'accent' | 'success' | 'warning' | 'error' | 'info';
    permissions: Permission[];
    system: string;
};
type RegistryCommand = {
    name: string;
    description: string;
    template: string;
};
type Registry = {
    version: string;
    counts: {
        routers: number;
        contentSkills: number;
        agents: number;
        commands: number;
    };
    routers: string[];
    agents: RegistryAgent[];
    commands: RegistryCommand[];
};
declare const registry: Registry;
export { registry };
declare const _default: Plugin.Plugin;
export default _default;
//# sourceMappingURL=index.d.ts.map