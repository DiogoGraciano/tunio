use serde::{Serialize, Serializer};

/// Application level error. It is serialized as a plain string so the
/// frontend can show a friendly message straight from `invoke` rejections.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Message(String),

    #[error("erro de rede: {0}")]
    Http(#[from] reqwest::Error),

    #[error("erro no banco de dados: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("erro de arquivo: {0}")]
    Io(#[from] std::io::Error),

    #[error("{context}: {source}")]
    Context {
        context: String,
        #[source]
        source: anyhow::Error,
    },

    #[error("erro interno: {0}")]
    Internal(String),
}

impl AppError {
    pub fn msg(message: impl Into<String>) -> Self {
        Self::Message(message.into())
    }

    pub fn context(context: impl Into<String>, source: impl Into<anyhow::Error>) -> Self {
        Self::Context {
            context: context.into(),
            source: source.into(),
        }
    }
}

impl From<anyhow::Error> for AppError {
    fn from(value: anyhow::Error) -> Self {
        Self::Internal(format!("{value:#}"))
    }
}

impl From<tokio::task::JoinError> for AppError {
    fn from(value: tokio::task::JoinError) -> Self {
        Self::Internal(format!("tarefa falhou: {value}"))
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
