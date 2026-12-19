//! Errors from reading and writing the Todo file.

use std::path::PathBuf;

#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("could not access {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("{path} is not valid UTF-8")]
    InvalidUtf8 { path: PathBuf },
    #[error("the Todo file changed after this command was issued; nothing was written")]
    StaleCommand,
    /// A write landed, but the session moved on before accepting it: reread the file (see
    /// [`crate::TodoSession::prepare_reread`]) before anything else.
    #[error("{path} was changed, but the session had moved on; reread the file")]
    StaleWrite { path: PathBuf },
    #[error("{message}")]
    InvalidCommand { message: String },
    #[error("{path} was replaced, but the change could not be confirmed on disk: {source}")]
    WriteUnconfirmed {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
}
