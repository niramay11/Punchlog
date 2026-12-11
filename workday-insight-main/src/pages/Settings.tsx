import { AppLayout } from "@/components/layout/AppLayout";
import { SettingsForm, SettingsSectionsMenu } from "@/components/SettingsForm";

const Settings = () => (
  <AppLayout>
    <div className="space-y-6">
      {/* Jump-to-section menu — rendered as a zero-height sticky strip so the
          button sits in line with the title row, yet stays pinned below the
          56px app header (top-16) while the form scrolls. pointer-events-none
          on the strip so it never blocks clicks on content behind it. */}
      <div className="sticky top-16 z-10 flex h-0 justify-end pointer-events-none">
        <div className="pointer-events-auto">
          <SettingsSectionsMenu />
        </div>
      </div>
      <div className="!mt-0">
        <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Settings</h1>
        <p className="text-muted-foreground mt-1">Configure your application preferences</p>
      </div>

      <SettingsForm />
    </div>
  </AppLayout>
);

export default Settings;
