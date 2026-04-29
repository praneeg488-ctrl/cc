"""
Finance AI Buddy — Production FastAPI Backend
===============================================
Single-file backend providing chat, RAG, multi-agent workflows,
file ingestion, plotting, and document management.
"""

import asyncio
import base64
import hashlib
import io
import json
import logging
import os
import re
import tempfile
import traceback
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

import faiss
import httpx
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("finance_ai_buddy")

BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
VECTOR_DB_DIR = BASE_DIR / "vector_db"
METADATA_FILE = BASE_DIR / "metadata.json"

DOTENV_FILE = BASE_DIR / ".env"

_env_defaults: Dict[str, str] = {}
if DOTENV_FILE.exists():
    for _line in DOTENV_FILE.read_text(encoding="utf-8").splitlines():
        _line = _line.strip()
        if _line and not _line.startswith("#") and "=" in _line:
            _k, _, _v = _line.partition("=")
            _env_defaults[_k.strip()] = _v.strip().strip('"').strip("'")

UPLOADS_DIR.mkdir(exist_ok=True)
VECTOR_DB_DIR.mkdir(exist_ok=True)

EMBEDDING_MODEL_DEFAULT = "text-embedding-ada-002"
CHUNK_SIZE = 500
CHUNK_OVERLAP = 50
TOP_K = 5


def load_metadata() -> Dict[str, Any]:
    if METADATA_FILE.exists():
        with open(METADATA_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_metadata(metadata: Dict[str, Any]) -> None:
    with open(METADATA_FILE, "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2, ensure_ascii=False)


def generate_doc_id(filename: str) -> str:
    raw = f"{filename}-{uuid.uuid4().hex[:8]}"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def simple_tokenize(text: str) -> List[str]:
    return text.split()


def chunk_text(
    text: str, chunk_size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP
) -> List[str]:
    tokens = simple_tokenize(text)
    if not tokens:
        return []
    chunks: List[str] = []
    start = 0
    while start < len(tokens):
        end = start + chunk_size
        chunk_tokens = tokens[start:end]
        chunks.append(" ".join(chunk_tokens))
        start += chunk_size - overlap
        if start >= len(tokens):
            break
    return chunks


def _build_headers(
    api_key: str, content_type: str = "application/json"
) -> Dict[str, str]:
    """Build request headers. Only include Authorization if api_key is provided."""
    headers: Dict[str, str] = {"Content-Type": content_type}
    if api_key and api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    return headers


async def get_embeddings(
    texts: List[str],
    api_key: str,
    api_url: str,
    embedding_model: str = EMBEDDING_MODEL_DEFAULT,
) -> List[List[float]]:
    if not texts:
        return []
    openai_base = api_url.rstrip("/")
    url = f"{openai_base}/embeddings"
    headers = _build_headers(api_key)
    payload = {
        "model": embedding_model,
        "input": texts,
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        response = await client.post(url, json=payload, headers=headers)
        response.raise_for_status()
        data = response.json()
        sorted_data = sorted(data["data"], key=lambda x: x["index"])
        return [item["embedding"] for item in sorted_data]


def build_faiss_index(embeddings: List[List[float]]) -> faiss.IndexFlatIP:
    dim = len(embeddings[0])
    index = faiss.IndexFlatIP(dim)
    vectors = np.array(embeddings, dtype=np.float32)
    faiss.normalize_L2(vectors)
    index.add(vectors)
    return index


def save_faiss_index(index: faiss.Index, document_id: str) -> Path:
    doc_dir = VECTOR_DB_DIR / document_id
    doc_dir.mkdir(parents=True, exist_ok=True)
    index_path = doc_dir / "index.faiss"
    faiss.write_index(index, str(index_path))
    return index_path


def load_faiss_index(document_id: str) -> Optional[faiss.Index]:
    index_path = VECTOR_DB_DIR / document_id / "index.faiss"
    if not index_path.exists():
        return None
    return faiss.read_index(str(index_path))


def save_chunks(chunks: List[str], document_id: str) -> Path:
    doc_dir = VECTOR_DB_DIR / document_id
    doc_dir.mkdir(parents=True, exist_ok=True)
    chunks_path = doc_dir / "chunks.json"
    with open(chunks_path, "w", encoding="utf-8") as f:
        json.dump(chunks, f, ensure_ascii=False)
    return chunks_path


def load_chunks(document_id: str) -> Optional[List[str]]:
    chunks_path = VECTOR_DB_DIR / document_id / "chunks.json"
    if not chunks_path.exists():
        return None
    with open(chunks_path, "r", encoding="utf-8") as f:
        return json.load(f)


async def stream_chat_completion(
    messages: List[Dict[str, str]],
    api_key: str,
    api_url: str,
    model: str,
    temperature: float = 0.7,
    max_tokens: int = 4096,
):
    openai_base = api_url.rstrip("/")
    url = f"{openai_base}/chat/completions"
    headers = _build_headers(api_key)
    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True,
    }
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(300.0, connect=30.0)
        ) as client:
            async with client.stream(
                "POST", url, json=payload, headers=headers
            ) as response:
                if response.status_code >= 400:
                    error_body = await response.aread()
                    error_msg = error_body.decode("utf-8", errors="replace")
                    try:
                        error_json = json.loads(error_msg)
                        error_msg = error_json.get("error", {}).get(
                            "message", error_msg
                        )
                        if not error_msg:
                            error_msg = error_json.get("detail", error_msg)
                        if not error_msg:
                            error_msg = str(error_json)
                    except (json.JSONDecodeError, AttributeError):
                        pass
                    error_data = json.dumps(
                        {
                            "error": True,
                            "message": f"LLM Server Error ({response.status_code}): {error_msg}",
                        },
                        ensure_ascii=False,
                    )
                    yield f"data: {error_data}\n\n"
                    yield "data: [DONE]\n\n"
                    return

                async for line in response.aiter_lines():
                    if line.startswith("data: "):
                        data_str = line[6:]
                        if data_str.strip() == "[DONE]":
                            yield "data: [DONE]\n\n"
                            break
                        yield f"data: {data_str}\n\n"
    except httpx.ConnectError:
        error_data = json.dumps(
            {
                "error": True,
                "message": f"Cannot connect to LLM server at {url}. Is the server running?",
            },
            ensure_ascii=False,
        )
        yield f"data: {error_data}\n\n"
        yield "data: [DONE]\n\n"
    except Exception as exc:
        error_msg = str(exc)
        if "ChatTemplateResolutionError" in error_msg:
            error_msg = (
                "The model does not have a chat template defined. "
                "Please use an instruct/chat model (e.g., llama-3-instruct) "
                "or start vLLM with the --chat-template flag."
            )
        elif "ConnectionRefused" in error_msg or "connect" in error_msg.lower():
            error_msg = f"Cannot connect to LLM server at {url}. Is the server running?"
        error_data = json.dumps(
            {"error": True, "message": f"LLM Error: {error_msg}"},
            ensure_ascii=False,
        )
        yield f"data: {error_data}\n\n"
        yield "data: [DONE]\n\n"


def extract_pdf_text(file_path: str) -> str:
    text_parts: List[str] = []
    try:
        import pdfplumber

        with pdfplumber.open(file_path) as pdf:
            for page in pdf.pages:
                page_text = page.extract_text()
                if page_text:
                    text_parts.append(page_text)
                tables = page.extract_tables()
                for table in tables:
                    if table:
                        header = table[0] if table else []
                        rows = table[1:] if len(table) > 1 else []
                        if header:
                            text_parts.append(" | ".join(str(h) for h in header))
                        for row in rows:
                            text_parts.append(" | ".join(str(c) for c in row))
    except ImportError:
        try:
            from PyPDF2 import PdfReader

            reader = PdfReader(file_path)
            for page in reader.pages:
                page_text = page.extract_text()
                if page_text:
                    text_parts.append(page_text)
        except ImportError:
            raise HTTPException(
                status_code=500,
                detail="No PDF library available. Install pdfplumber or PyPDF2.",
            )
    return "\n\n".join(text_parts)


def extract_csv_text(file_path: str) -> str:
    df = pd.read_csv(file_path)
    text_parts: List[str] = []
    text_parts.append(f"Columns: {', '.join(df.columns.tolist())}")
    text_parts.append(f"Shape: {df.shape[0]} rows x {df.shape[1]} columns")
    text_parts.append(
        f"\nSummary Statistics:\n{df.describe(include='all').to_string()}"
    )
    text_parts.append(f"\nFirst 50 rows:\n{df.head(50).to_string(index=False)}")
    text_parts.append(f"\nData Types:\n{df.dtypes.to_string()}")
    for col in df.select_dtypes(include=[np.number]).columns:
        text_parts.append(
            f"\n{col}: min={df[col].min()}, max={df[col].max()}, "
            f"mean={df[col].mean():.2f}, median={df[col].median():.2f}"
        )
    return "\n".join(text_parts)


def extract_excel_text(file_path: str) -> str:
    xls = pd.ExcelFile(file_path)
    text_parts: List[str] = []
    for sheet_name in xls.sheet_names:
        df = pd.read_excel(xls, sheet_name=sheet_name)
        text_parts.append(f"=== Sheet: {sheet_name} ===")
        text_parts.append(f"Columns: {', '.join(df.columns.tolist())}")
        text_parts.append(f"Shape: {df.shape[0]} rows x {df.shape[1]} columns")
        text_parts.append(
            f"\nSummary Statistics:\n{df.describe(include='all').to_string()}"
        )
        text_parts.append(f"\nFirst 50 rows:\n{df.head(50).to_string(index=False)}")
    return "\n\n".join(text_parts)


def extract_ppt_text(file_path: str) -> str:
    from pptx import Presentation

    prs = Presentation(file_path)
    text_parts: List[str] = []
    for i, slide in enumerate(prs.slides, 1):
        slide_texts: List[str] = [f"--- Slide {i} ---"]
        for shape in slide.shapes:
            if shape.has_text_frame:
                for paragraph in shape.text_frame.paragraphs:
                    text = paragraph.text.strip()
                    if text:
                        slide_texts.append(text)
            if shape.has_table:
                table = shape.table
                for row_idx, row in enumerate(table.rows):
                    row_data = [cell.text.strip() for cell in row.cells]
                    slide_texts.append(" | ".join(row_data))
        text_parts.append("\n".join(slide_texts))
    return "\n\n".join(text_parts)


def detect_file_type(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    mapping = {
        ".pdf": "pdf",
        ".csv": "csv",
        ".xlsx": "excel",
        ".xls": "excel",
        ".pptx": "ppt",
        ".ppt": "ppt",
    }
    return mapping.get(ext, "unknown")


def extract_text(file_path: str, file_type: str) -> str:
    extractors = {
        "pdf": extract_pdf_text,
        "csv": extract_csv_text,
        "excel": extract_excel_text,
        "ppt": extract_ppt_text,
    }
    extractor = extractors.get(file_type)
    if not extractor:
        raise HTTPException(
            status_code=400, detail=f"Unsupported file type: {file_type}"
        )
    return extractor(file_path)


SUPPORTED_EXTENSIONS = {".pdf", ".csv", ".xlsx", ".xls", ".pptx", ".ppt"}


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    messages: List[ChatMessage]
    api_key: str
    api_url: str = "http://localhost:8501/v1"
    model: str = "gpt-4"


class QueryRequest(BaseModel):
    query: str
    document_id: str
    api_key: str
    api_url: str = "http://localhost:8501/v1"
    model: str = "gpt-4"
    embedding_model: str = EMBEDDING_MODEL_DEFAULT


class AgentRequest(BaseModel):
    task: str
    document_id: str
    api_key: str
    api_url: str = "http://localhost:8501/v1"
    model: str = "gpt-4"
    embedding_model: str = EMBEDDING_MODEL_DEFAULT


class PlotRequest(BaseModel):
    query: str
    document_id: str
    chart_type: str = "auto"
    api_key: str
    api_url: str = "http://localhost:8501/v1"
    model: str = "gpt-4"
    embedding_model: str = EMBEDDING_MODEL_DEFAULT


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Finance AI Buddy backend starting up")
    yield
    logger.info("Finance AI Buddy backend shutting down")


app = FastAPI(
    title="Finance AI Buddy",
    description="Production backend for Finance AI Buddy — chat, RAG, agents, plotting",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Unhandled exception: {exc}\n{traceback.format_exc()}")
    return JSONResponse(
        status_code=500,
        content={"detail": str(exc), "type": type(exc).__name__},
    )


@app.post("/chat")
async def chat(request: ChatRequest):
    messages_payload = [
        {"role": m.role, "content": m.content} for m in request.messages
    ]
    return StreamingResponse(
        stream_chat_completion(
            messages=messages_payload,
            api_key=request.api_key,
            api_url=request.api_url,
            model=request.model,
        ),
        media_type="text/event-stream",
    )


@app.get("/config")
async def get_config():
    return {
        "api_url": _env_defaults.get("DEFAULT_API_URL", ""),
        "api_key": _env_defaults.get("DEFAULT_API_KEY", ""),
        "model": _env_defaults.get("DEFAULT_MODEL", ""),
    }


@app.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    api_key: str = "",
    api_url: str = "http://localhost:8501/v1",
    embedding_model: str = EMBEDDING_MODEL_DEFAULT,
):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No filename provided")

    ext = Path(file.filename).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Supported: {sorted(SUPPORTED_EXTENSIONS)}",
        )

    if not api_key:
        raise HTTPException(
            status_code=400, detail="api_key is required for embedding generation"
        )

    document_id = generate_doc_id(file.filename)

    file_path = UPLOADS_DIR / f"{document_id}_{file.filename}"
    with open(file_path, "wb") as f:
        content = await file.read()
        f.write(content)

    file_type = detect_file_type(file.filename)
    try:
        text = extract_text(str(file_path), file_type)
    except Exception as exc:
        if file_path.exists():
            file_path.unlink()
        raise HTTPException(status_code=422, detail=f"Failed to extract text: {exc}")

    if not text.strip():
        if file_path.exists():
            file_path.unlink()
        raise HTTPException(
            status_code=422, detail="No text could be extracted from the file"
        )

    chunks = chunk_text(text, CHUNK_SIZE, CHUNK_OVERLAP)
    if not chunks:
        if file_path.exists():
            file_path.unlink()
        raise HTTPException(
            status_code=422, detail="Document produced no chunks after processing"
        )

    try:
        embeddings = await get_embeddings(chunks, api_key, api_url, embedding_model)
    except Exception as exc:
        if file_path.exists():
            file_path.unlink()
        raise HTTPException(
            status_code=502, detail=f"Embedding generation failed: {exc}"
        )

    index = build_faiss_index(embeddings)
    save_faiss_index(index, document_id)
    save_chunks(chunks, document_id)

    metadata = load_metadata()
    metadata[document_id] = {
        "document_id": document_id,
        "filename": file.filename,
        "file_type": file_type,
        "file_path": str(file_path),
        "chunks": len(chunks),
        "size_bytes": len(content),
        "embedding_model": embedding_model,
    }
    save_metadata(metadata)

    return {
        "document_id": document_id,
        "filename": file.filename,
        "chunks": len(chunks),
        "message": f"Successfully ingested '{file.filename}' with {len(chunks)} chunks",
    }


@app.post("/query")
async def query_document(request: QueryRequest):
    chunks = load_chunks(request.document_id)
    if chunks is None:
        raise HTTPException(
            status_code=404, detail=f"Document '{request.document_id}' not found"
        )

    index = load_faiss_index(request.document_id)
    if index is None:
        raise HTTPException(
            status_code=404,
            detail=f"Vector index for '{request.document_id}' not found",
        )

    try:
        query_embedding = await get_embeddings(
            [request.query], request.api_key, request.api_url, request.embedding_model
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Query embedding failed: {exc}")

    query_vector = np.array(query_embedding, dtype=np.float32)
    faiss.normalize_L2(query_vector)
    scores, indices = index.search(query_vector, min(TOP_K, len(chunks)))

    relevant_chunks: List[str] = []
    for idx in indices[0]:
        if 0 <= idx < len(chunks):
            relevant_chunks.append(chunks[idx])

    context = "\n\n---\n\n".join(relevant_chunks)

    system_prompt = (
        "You are a financial data analysis assistant. "
        "Use the following context from the uploaded document to answer the user's question. "
        "If the answer cannot be found in the context, say so clearly. "
        "Provide precise, data-driven responses.\n\n"
        f"Document Context:\n{context}"
    )

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": request.query},
    ]

    return StreamingResponse(
        stream_chat_completion(
            messages=messages,
            api_key=request.api_key,
            api_url=request.api_url,
            model=request.model,
        ),
        media_type="text/event-stream",
    )


async def _call_llm_non_streaming(
    messages: List[Dict[str, str]],
    api_key: str,
    api_url: str,
    model: str,
    temperature: float = 0.7,
    max_tokens: int = 4096,
) -> str:
    openai_base = api_url.rstrip("/")
    url = f"{openai_base}/chat/completions"
    headers = _build_headers(api_key)
    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": False,
    }
    async with httpx.AsyncClient(timeout=httpx.Timeout(300.0, connect=30.0)) as client:
        response = await client.post(url, json=payload, headers=headers)
        response.raise_for_status()
        data = response.json()
        return data["choices"][0]["message"]["content"]


def _build_sse_event(event_type: str, agent_name: str, content: str) -> str:
    event_data = json.dumps(
        {"type": event_type, "agent": agent_name, "content": content},
        ensure_ascii=False,
    )
    return f"event: {event_type}\ndata: {event_data}\n\n"


async def agent_workflow_stream(request: AgentRequest):
    chunks = load_chunks(request.document_id)
    if chunks is None:
        yield _build_sse_event(
            "error", "system", f"Document '{request.document_id}' not found"
        )
        yield "data: [DONE]\n\n"
        return

    index = load_faiss_index(request.document_id)
    if index is None:
        yield _build_sse_event(
            "error", "system", f"Vector index for '{request.document_id}' not found"
        )
        yield "data: [DONE]\n\n"
        return

    try:
        query_embedding = await get_embeddings(
            [request.task], request.api_key, request.api_url, request.embedding_model
        )
    except Exception as exc:
        yield _build_sse_event("error", "system", f"Embedding failed: {exc}")
        yield "data: [DONE]\n\n"
        return

    query_vector = np.array(query_embedding, dtype=np.float32)
    faiss.normalize_L2(query_vector)
    scores, indices = index.search(query_vector, min(TOP_K, len(chunks)))

    relevant_chunks: List[str] = []
    for idx in indices[0]:
        if 0 <= idx < len(chunks):
            relevant_chunks.append(chunks[idx])

    document_context = "\n\n---\n\n".join(relevant_chunks)

    metadata = load_metadata()
    doc_meta = metadata.get(request.document_id, {})
    filename = doc_meta.get("filename", "unknown")

    yield _build_sse_event(
        "status",
        "system",
        f"Loaded document '{filename}' with {len(relevant_chunks)} relevant chunks",
    )

    # --- Agent 1: Document Parser Agent ---
    yield _build_sse_event(
        "status", "Document Parser Agent", "Parsing and structuring document data..."
    )

    parser_messages = [
        {
            "role": "system",
            "content": (
                "You are a Document Parser Agent specializing in financial documents. "
                "Your job is to parse, structure, and summarize the key information from the document. "
                "Extract: key metrics, dates, entities, financial figures, trends, and data tables. "
                "Provide a structured summary."
            ),
        },
        {
            "role": "user",
            "content": f"Parse and structure the following document data:\n\n{document_context}",
        },
    ]

    try:
        parser_output = await _call_llm_non_streaming(
            parser_messages, request.api_key, request.api_url, request.model
        )
    except Exception as exc:
        yield _build_sse_event("error", "Document Parser Agent", str(exc))
        yield "data: [DONE]\n\n"
        return

    yield _build_sse_event("agent_output", "Document Parser Agent", parser_output)

    # --- Agent 2: Data Analyst Agent ---
    yield _build_sse_event(
        "status",
        "Data Analyst Agent",
        "Analyzing financial data and generating insights...",
    )

    analyst_messages = [
        {
            "role": "system",
            "content": (
                "You are a Data Analyst Agent specializing in financial analysis. "
                "Your job is to analyze the parsed document data and generate actionable financial insights. "
                "Identify trends, anomalies, risks, opportunities, and provide quantitative analysis. "
                "Be specific with numbers and percentages where possible."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Based on the following parsed document data, perform a thorough financial analysis "
                f"for the task: {request.task}\n\n"
                f"Parsed Data:\n{parser_output}"
            ),
        },
    ]

    try:
        analyst_output = await _call_llm_non_streaming(
            analyst_messages, request.api_key, request.api_url, request.model
        )
    except Exception as exc:
        yield _build_sse_event("error", "Data Analyst Agent", str(exc))
        yield "data: [DONE]\n\n"
        return

    yield _build_sse_event("agent_output", "Data Analyst Agent", analyst_output)

    # --- Agent 3: Visualization Agent ---
    yield _build_sse_event(
        "status",
        "Visualization Agent",
        "Creating visual representations and final summary...",
    )

    viz_messages = [
        {
            "role": "system",
            "content": (
                "You are a Visualization Agent specializing in presenting financial data. "
                "Your job is to describe what charts or visualizations would best represent the analysis, "
                "and provide a final synthesized summary combining all agent outputs. "
                "Describe specific chart types (bar, line, pie, scatter, heatmap) with data specifications. "
                "Provide the final executive summary."
            ),
        },
        {
            "role": "user",
            "content": (
                f"Based on the following analysis, describe optimal visualizations and provide "
                f"a final executive summary for the task: {request.task}\n\n"
                f"Parsed Data:\n{parser_output}\n\n"
                f"Analysis:\n{analyst_output}"
            ),
        },
    ]

    try:
        viz_output = await _call_llm_non_streaming(
            viz_messages, request.api_key, request.api_url, request.model
        )
    except Exception as exc:
        yield _build_sse_event("error", "Visualization Agent", str(exc))
        yield "data: [DONE]\n\n"
        return

    yield _build_sse_event("agent_output", "Visualization Agent", viz_output)

    final_summary = json.dumps(
        {
            "document_parser": parser_output,
            "data_analyst": analyst_output,
            "visualization": viz_output,
        },
        ensure_ascii=False,
    )
    yield _build_sse_event("complete", "system", final_summary)
    yield "data: [DONE]\n\n"


@app.post("/agent")
async def agent_endpoint(request: AgentRequest):
    return StreamingResponse(
        agent_workflow_stream(request),
        media_type="text/event-stream",
    )


def _extract_python_code(llm_output: str) -> str:
    pattern = r"```(?:python)?\s*\n(.*?)```"
    matches = re.findall(pattern, llm_output, re.DOTALL)
    if matches:
        return matches[0].strip()
    lines = llm_output.strip().split("\n")
    code_lines = []
    in_code = False
    for line in lines:
        stripped = line.strip()
        if (
            stripped.startswith("import ")
            or stripped.startswith("from ")
            or stripped.startswith("fig")
            or stripped.startswith("ax")
            or stripped.startswith("plt")
        ):
            in_code = True
        if in_code:
            code_lines.append(line)
    if code_lines:
        return "\n".join(code_lines)
    return llm_output.strip()


def _sanitize_chart_code(code: str) -> str:
    forbidden = [
        "os.system",
        "subprocess",
        "import os",
        "import subprocess",
        "import sys",
        "open(",
        "__import__",
        "eval(",
        "exec(",
        "compile(",
        "shutil",
        "pathlib",
        "rm ",
        "rmdir",
    ]
    for token in forbidden:
        if token in code:
            raise HTTPException(
                status_code=400, detail=f"Forbidden pattern in generated code: {token}"
            )
    return code


def _execute_chart_code(code: str, df: Optional[pd.DataFrame] = None) -> bytes:
    buf = io.BytesIO()
    namespace: Dict[str, Any] = {
        "plt": plt,
        "np": np,
        "pd": pd,
        "io": io,
        "buf": buf,
    }
    if df is not None:
        namespace["df"] = df
    code_with_save = code
    save_patterns = ["plt.savefig", "fig.savefig"]
    if not any(p in code_with_save for p in save_patterns):
        code_with_save += "\nplt.tight_layout()\nplt.savefig(buf, format='png', dpi=150, bbox_inches='tight')\nplt.close()"
    try:
        exec(code_with_save, namespace)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Chart execution error: {exc}")
    buf.seek(0)
    return buf.read()


def _load_dataframe_for_document(document_id: str) -> Optional[pd.DataFrame]:
    metadata = load_metadata()
    doc_meta = metadata.get(document_id)
    if not doc_meta:
        return None
    file_path = doc_meta.get("file_path")
    if not file_path or not Path(file_path).exists():
        return None
    file_type = doc_meta.get("file_type", "")
    try:
        if file_type == "csv":
            return pd.read_csv(file_path)
        elif file_type == "excel":
            xls = pd.ExcelFile(file_path)
            return pd.read_excel(xls, sheet_name=xls.sheet_names[0])
    except Exception:
        pass
    return None


@app.post("/plot")
async def generate_plot(request: PlotRequest):
    chunks = load_chunks(request.document_id)
    if chunks is None:
        raise HTTPException(
            status_code=404, detail=f"Document '{request.document_id}' not found"
        )

    df = _load_dataframe_for_document(request.document_id)
    context = "\n\n".join(chunks[:10])

    chart_instructions = ""
    if request.chart_type != "auto":
        chart_instructions = (
            f"The user specifically wants a {request.chart_type} chart. "
        )

    df_info = ""
    if df is not None:
        df_info = (
            f"\n\nThe document has a DataFrame available as 'df' with columns: {df.columns.tolist()} "
            f"and shape {df.shape}.\n"
            f"Column dtypes:\n{df.dtypes.to_string()}\n"
            f"Sample data:\n{df.head(5).to_string()}"
        )

    code_gen_messages = [
        {
            "role": "system",
            "content": (
                "You are a Python chart generation agent. Generate ONLY Python code using matplotlib "
                "to create the requested chart. "
                "Rules:\n"
                "1. Use matplotlib (imported as plt) and numpy (imported as np)\n"
                "2. If the data is available as a DataFrame 'df', use it directly\n"
                "3. Do NOT call plt.show()\n"
                "4. Do NOT save the figure — it will be saved automatically\n"
                "5. Include proper labels, title, and formatting\n"
                "6. Use professional styling with colors appropriate for financial data\n"
                "7. Wrap the code in ```python``` code block\n"
                f"{chart_instructions}"
            ),
        },
        {
            "role": "user",
            "content": (
                f"Generate matplotlib Python code for the following chart request:\n"
                f"Query: {request.query}\n\n"
                f"Document context:\n{context}\n"
                f"{df_info}"
            ),
        },
    ]

    try:
        llm_output = await _call_llm_non_streaming(
            code_gen_messages,
            request.api_key,
            request.api_url,
            request.model,
            temperature=0.2,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"LLM code generation failed: {exc}"
        )

    code = _extract_python_code(llm_output)
    code = _sanitize_chart_code(code)

    try:
        image_bytes = _execute_chart_code(code, df)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Chart rendering failed: {exc}")

    b64 = base64.b64encode(image_bytes).decode("utf-8")
    data_uri = f"data:image/png;base64,{b64}"

    return {"image": data_uri}


@app.get("/documents")
async def list_documents():
    metadata = load_metadata()
    documents = list(metadata.values())
    return {"documents": documents, "count": len(documents)}


@app.delete("/documents/{document_id}")
async def delete_document(document_id: str):
    metadata = load_metadata()
    if document_id not in metadata:
        raise HTTPException(
            status_code=404, detail=f"Document '{document_id}' not found"
        )

    doc_meta = metadata[document_id]

    file_path = doc_meta.get("file_path")
    if file_path and Path(file_path).exists():
        try:
            Path(file_path).unlink()
        except OSError as exc:
            logger.warning(f"Failed to delete file {file_path}: {exc}")

    vector_dir = VECTOR_DB_DIR / document_id
    if vector_dir.exists():
        for child in vector_dir.iterdir():
            try:
                child.unlink()
            except OSError as exc:
                logger.warning(f"Failed to delete {child}: {exc}")
        try:
            vector_dir.rmdir()
        except OSError as exc:
            logger.warning(f"Failed to remove directory {vector_dir}: {exc}")

    del metadata[document_id]
    save_metadata(metadata)

    return {
        "message": f"Document '{document_id}' deleted successfully",
        "document_id": document_id,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("api:app", host="0.0.0.0", port=8000, reload=True)
