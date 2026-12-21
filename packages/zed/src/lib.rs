use std::fs;
use zed_extension_api::{self as zed, settings::LspSettings, LanguageServerId, Result};

const PACKAGE_NAME: &str = "edge-volar-lsp";
const SERVER_PATH: &str = "node_modules/edge-volar-lsp/build/bin/server.js";

struct EdgeVolarExtension {
    did_find_server: bool,
}

impl EdgeVolarExtension {
    fn server_exists(&self) -> bool {
        fs::metadata(SERVER_PATH).is_ok_and(|stat| stat.is_file())
    }

    /// Installs `edge-volar-lsp` into the extension's own folder and returns the path of its entry file.
    /// Nothing is installed globally: the language server is an npm package that runs on the Node.js that Zed ships.
    fn server_script_path(&mut self, language_server_id: &LanguageServerId) -> Result<String> {
        let server_exists = self.server_exists();

        if self.did_find_server && server_exists {
            return Ok(SERVER_PATH.to_string());
        }

        zed::set_language_server_installation_status(
            language_server_id,
            &zed::LanguageServerInstallationStatus::CheckingForUpdate,
        );

        let version = zed::npm_package_latest_version(PACKAGE_NAME)?;

        if !server_exists || zed::npm_package_installed_version(PACKAGE_NAME)?.as_ref() != Some(&version) {
            zed::set_language_server_installation_status(
                language_server_id,
                &zed::LanguageServerInstallationStatus::Downloading,
            );

            let result = zed::npm_install_package(PACKAGE_NAME, &version);

            match result {
                Ok(()) => {
                    if !self.server_exists() {
                        return Err(format!(
                            "installed package '{PACKAGE_NAME}' did not contain the expected path '{SERVER_PATH}'"
                        ));
                    }
                }
                Err(error) => {
                    if !self.server_exists() {
                        return Err(error);
                    }
                }
            }
        }

        self.did_find_server = true;
        Ok(SERVER_PATH.to_string())
    }
}

impl zed::Extension for EdgeVolarExtension {
    fn new() -> Self {
        Self { did_find_server: false }
    }

    fn language_server_command(
        &mut self,
        language_server_id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        // 1. A binary chosen in the user's settings: "lsp": { "edge-volar": { "binary": { "path": ... } } }
        if let Ok(settings) = LspSettings::for_worktree(language_server_id.as_ref(), worktree) {
            if let Some(binary) = settings.binary {
                if let Some(path) = binary.path {
                    return Ok(zed::Command {
                        command: path,
                        args: binary.arguments.unwrap_or_else(|| vec!["--stdio".to_string()]),
                        env: worktree.shell_env(),
                    });
                }
            }
        }

        // 2. An `edge-volar-lsp` the user already installed, for example with `npm i -g edge-volar-lsp`.
        if let Some(path) = worktree.which(PACKAGE_NAME) {
            return Ok(zed::Command {
                command: path,
                args: vec!["--stdio".to_string()],
                env: worktree.shell_env(),
            });
        }

        // 3. Otherwise the extension installs it from npm, into its own folder.
        let script = self.server_script_path(language_server_id)?;
        let script = std::env::current_dir()
            .map_err(|error| error.to_string())?
            .join(script)
            .to_string_lossy()
            .to_string();

        Ok(zed::Command {
            command: zed::node_binary_path()?,
            args: vec![script, "--stdio".to_string()],
            env: worktree.shell_env(),
        })
    }
}

zed::register_extension!(EdgeVolarExtension);
