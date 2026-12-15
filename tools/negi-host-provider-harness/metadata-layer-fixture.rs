// OFFLINE TEST ENTRY ONLY. This is not the registered provider binary.
//! Dedicated host protocol: process policy is installed before any config/auth
//! loading. This is a distinct executable, never a mode of the installed CLI.
use clap::Parser;
use codex_app_server::AppServerRuntimeOptions;
use codex_app_server::AppServerTransport;
use codex_app_server::PluginStartupTasks;
use codex_app_server::RemoteControlStartupMode;
use codex_arg0::Arg0DispatchPaths;
use codex_config::LoaderOverrides;
use codex_protocol::protocol::SessionSource;
use codex_utils_cli::CliConfigOverrides;
use codex_websocket_auth::WebsocketAuthArgs;

#[derive(Parser)]
#[command(version)]
struct Args {
    /// Host registration only; immutable exact dynamic broker names. Empty for metadata.
    #[arg(long)]
    tools: String,
    /// Test-only file injected as a system layer; never a production option.
    #[arg(long)]
    fixture_system_config: std::path::PathBuf,
}

fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let tools: Vec<String> = serde_json::from_str(&args.tools)?;
    codex_core::negi_isolation::install(tools)?;
    codex_core::negi_isolation::verify_tool_registration()?;
    // Do not dispatch helper aliases or create executable links in CODEX_HOME.
    // The bootstrap runtime type requires the self path even with no environments.
    // Helper aliases stay absent; the policy also removes paths from runtime config.
    tokio::runtime::Builder::new_multi_thread()
        .thread_stack_size(8 * 1024 * 1024)
        .enable_all()
        .build()?
        .block_on(async move {
            let loader_overrides = LoaderOverrides {
                system_config_path: Some(args.fixture_system_config),
                ignore_user_config: true,
                ignore_project_config: true,
                ignore_user_and_project_exec_policy_rules: true,
                ..Default::default()
            };
            let exit = codex_app_server::run_main_with_transport_options(
                Arg0DispatchPaths { codex_self_exe: Some(std::env::current_exe()?), ..Default::default() },
                CliConfigOverrides::default(),
                loader_overrides,
                /*strict_config*/ true,
                /*default_analytics_enabled*/ false,
                AppServerTransport::Stdio,
                SessionSource::from_startup_arg("vscode").map_err(anyhow::Error::msg)?,
                WebsocketAuthArgs::default().try_into_settings()?,
                AppServerRuntimeOptions {
                    plugin_startup_tasks: PluginStartupTasks::Skip,
                    remote_control_startup_mode: RemoteControlStartupMode::DisabledEphemeral,
                    managed_daemon: false,
                    ..Default::default()
                },
            )
            .await?;
            if exit == codex_app_server::AppServerExit::Forced {
                std::process::exit(0);
            }
            Ok(())
        })
}
