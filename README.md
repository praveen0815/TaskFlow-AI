# TaskFlow AI 🚀
### Intelligent Workflow Automation & Multi-Agent Orchestration Platform

TaskFlow AI is an AI-powered workflow automation platform that transforms natural-language instructions into structured, executable workflows.

It combines **Large Language Models (LLMs), AI agents, workflow orchestration, and a secure tool integration framework** to help automate repetitive business processes with controlled execution and human oversight.

Instead of manually configuring every automation step, users can describe what they want to accomplish, review the AI-generated workflow, and execute it through a structured orchestration engine.

---

## ✨ Key Features

### 🤖 AI-Powered Workflow Planning
- Convert natural-language instructions into structured workflows.
- Generate workflow steps using an LLM-powered planning service.
- Validate generated plans before execution.
- Maintain planning drafts and workflow provenance.

### 🔄 Workflow Management
- Create, retrieve, update, and manage workflows.
- Organize workflow steps and execution configurations.
- Track workflow status and execution history.
- Maintain structured workflow definitions.

### 🧠 Multi-Agent Orchestration
- Separate planning and execution responsibilities.
- Support modular agent-based workflow processing.
- Enable coordinated execution of multiple tasks.
- Design for extensible agent capabilities.

### 🛠️ Tool Registry & Integrations
- Centralized tool registration and discovery.
- Structured tool definitions and execution interfaces.
- Built-in tools and integration framework.
- Controlled execution through registered tools.

### ⚙️ Workflow Execution Engine
- Execute workflows through a structured execution engine.
- Process workflow steps with execution-state tracking.
- Handle execution failures and validation errors.
- Maintain a foundation for retries and advanced orchestration.

### 🔐 Security & Authentication
- JWT-based authentication.
- Password hashing using Argon2.
- Protected API endpoints.
- User-scoped workflow access.
- Input validation and controlled tool execution.
- Security-focused test coverage.

### 🗄️ Database & Persistence
- PostgreSQL for persistent application data.
- SQLAlchemy ORM for database operations.
- Alembic for database migrations.
- Redis integration for supporting background and caching workflows.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    A[User Request] --> B[FastAPI Backend]
    B --> C[Authentication & Validation]
    C --> D[AI Planning Service]
    D --> E[Workflow Plan]
    E --> F[Workflow Management]
    F --> G[Execution Engine]
    G --> H[Tool Registry]
    H --> I[Registered Tools & Integrations]
    I --> J[Execution Results]
    J --> K[Database & Audit Records]

    D --> L[LLM Provider]
    G --> M[Redis]
    F --> N[PostgreSQL]
```

### Architecture Overview

| Component | Responsibility |
|---|---|
| API Layer | Handles client requests and API routing |
| Authentication | Manages user identity and access control |
| Planning Service | Converts natural-language requests into workflow plans |
| Workflow Service | Manages workflow definitions and lifecycle |
| Execution Engine | Coordinates workflow execution |
| Tool Registry | Registers and manages available tools |
| Integration Layer | Provides interfaces for external integrations |
| PostgreSQL | Stores users, workflows, tools, and related records |
| Redis | Supports caching and asynchronous processing |

---

## 🧰 Technology Stack

| Category | Technologies |
|---|---|
| Backend | Python, FastAPI |
| AI & Orchestration | LangGraph, LLM Integration |
| Data Validation | Pydantic |
| Database | PostgreSQL |
| ORM | SQLAlchemy |
| Migrations | Alembic |
| Caching / Queue Infrastructure | Redis |
| Authentication | JWT, Argon2 |
| Testing | Pytest |
| Containerization | Docker, Docker Compose |
| API Documentation | OpenAPI, Swagger UI |

---

## 📁 Project Structure

```text
TaskFlow-AI/
│
├── backend/
│   ├── alembic/
│   │   └── versions/
│   │
│   ├── app/
│   │   ├── api/
│   │   │   ├── dependencies.py
│   │   │   └── v1/
│   │   │       ├── auth.py
│   │   │       ├── users.py
│   │   │       ├── tools.py
│   │   │       ├── workflows.py
│   │   │       └── router.py
│   │   │
│   │   ├── core/
│   │   │   ├── config.py
│   │   │   ├── errors.py
│   │   │   └── security.py
│   │   │
│   │   ├── models/
│   │   ├── schemas/
│   │   │
│   │   ├── services/
│   │   │   ├── planning/
│   │   │   ├── tools/
│   │   │   ├── auth.py
│   │   │   ├── execution_engine.py
│   │   │   └── workflows.py
│   │   │
│   │   ├── db.py
│   │   └── main.py
│   │
│   ├── tests/
│   ├── requirements.txt
│   ├── Dockerfile
│   └── alembic.ini
│
├── docs/
│   └── architecture.md
│
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites

Install the following tools:

- Python 3.11+
- PostgreSQL
- Redis
- Git
- Docker Desktop (optional)

### 1. Clone the Repository

```bash
git clone https://github.com/praveen0815/TaskFlow-AI.git
cd TaskFlow-AI
```

### 2. Create a Virtual Environment

**Windows PowerShell:**

```powershell
cd backend

python -m venv .venv

.\.venv\Scripts\Activate.ps1
```

### 3. Install Dependencies

```powershell
pip install -r requirements.txt
```

### 4. Configure Environment Variables

Create your local environment file using the example:

```powershell
Copy-Item ..\.env.example ..\.env
```

Configure the required database, Redis, authentication, and LLM provider settings in `.env`.

**Important:** Never commit `.env` or expose API keys, database passwords, or JWT secrets.

### 5. Run Database Migrations

From the `backend` directory:

```powershell
python -m alembic upgrade head
```

### 6. Start the Backend

```powershell
uvicorn app.main:app --reload
```

### 7. Access API Documentation

Once the backend is running:

| Resource | URL |
|---|---|
| API Base URL | http://localhost:8000 |
| Swagger UI | http://localhost:8000/docs |
| ReDoc | http://localhost:8000/redoc |
| OpenAPI Schema | http://localhost:8000/openapi.json |

---

## 🐳 Docker Setup

TaskFlow AI includes Docker configuration for containerized development.

From the project root:

```powershell
docker compose up --build
```

To run services in the background:

```powershell
docker compose up -d --build
```

To stop the services:

```powershell
docker compose down
```

To stop services and remove their named volumes:

```powershell
docker compose down -v
```

**Note:** The last command removes persisted container volumes and may delete local database data.

---

## 🔌 API Overview

The backend exposes versioned REST API endpoints.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/auth/register` | Register a user |
| POST | `/api/v1/auth/login` | Authenticate a user |
| GET | `/api/v1/users/me` | Retrieve authenticated user information |
| GET | `/api/v1/tools` | List registered tools |
| POST | `/api/v1/tools` | Register a tool |
| POST | `/api/v1/workflows` | Create a workflow |
| GET | `/api/v1/workflows` | List workflows |
| GET | `/api/v1/workflows/{workflow_id}` | Retrieve workflow details |

For the complete request and response schemas, refer to the Swagger documentation.

*Endpoint availability and exact request requirements should be verified against the current OpenAPI specification.*

---

## 🧪 Testing

TaskFlow AI uses Pytest for backend testing.

Run the test suite from the `backend` directory:

```powershell
pytest -v
```

Run tests with coverage:

```powershell
pytest --cov=app --cov-report=term-missing
```

The test suite includes coverage for:

- Authentication
- Security
- Workflow management
- AI planning
- Tool registry
- Workflow execution engine

---

## 🔒 Security Principles

TaskFlow AI is designed around controlled and secure automation.

- Authenticated access to protected resources.
- Password hashing instead of plaintext storage.
- Input validation using typed schemas.
- User-scoped data access.
- Registered tools rather than unrestricted execution.
- Separation of planning and execution responsibilities.
- Secure handling of environment variables and credentials.

Sensitive external actions should use explicit authorization and human approval before execution.

---

## 🎯 Example Use Case

**User Request:**

> When a new customer support ticket arrives, classify the issue, determine its priority, assign the appropriate team, prepare a response, and request approval before sending it.

**Expected Workflow:**

```text
New Support Ticket
        |
        v
   Classify Issue
        |
        v
  Determine Priority
        |
        v
   Assign Team
        |
        v
  Generate Response
        |
        v
  Human Approval
        |
        v
  Send Response
        |
        v
  Record Execution
```

This demonstrates how natural-language instructions can be transformed into structured automation workflows with controlled execution.

---

## 👨‍💻 Author

**Praveenkumar R.**

---

<p align="center">
  <b>TaskFlow AI</b><br/>
  Turning ideas into intelligent workflows.
</p>
