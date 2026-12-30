"""What Contoso HR and CRM can do: eight tools that AI models see, plus one that only its own views use.

Every tool carries a title, a clear description, parameter descriptions and the four
annotation hints. Cowork treats tools WITHOUT annotations as destructive and asks the user
to confirm each call; with annotations only the two write tools (book_leave, create_case)
prompt.
"""

from contextlib import contextmanager
from typing import Annotated, Any, Literal

from fastmcp import Context, FastMCP
from fastmcp.exceptions import ToolError
from fastmcp.server.dependencies import get_http_request
from pydantic import Field

from .evidence import build_evidence
from .identity import Caller, caller_from_request
from .mcp_apps import ACCOUNT_PIPELINE_URI, LEAVE_BOOKING_URI
from .middleware import ClientRegistry
from .settings import Settings
from .store import DemoError, DemoStore, parse_iso_date

LeaveType = Literal["annual", "sick", "parental"]
CaseStatus = Literal["open", "closed", "all"]
CaseCategory = Literal["conflict_of_interest", "gifts_and_hospitality", "data_privacy", "policy_exception", "other"]
CaseSeverity = Literal["low", "medium", "high"]


WRITES = frozenset({"book_leave", "create_case"})
"""The two tools that change something."""


def _hints(title: str, *, read_only: bool, idempotent: bool = False) -> dict[str, Any]:
    return {
        "title": title,
        "readOnlyHint": read_only,
        "destructiveHint": False,
        "idempotentHint": idempotent,
        "openWorldHint": False,
    }


@contextmanager
def _user_errors():
    try:
        yield
    except DemoError as exc:
        raise ToolError(str(exc)) from exc


def register_tools(mcp: FastMCP, settings: Settings, store: DemoStore, clients: ClientRegistry) -> None:
    def current_request():
        try:
            return get_http_request()
        except RuntimeError:  # stdio transport: there is no HTTP request
            return None

    def current_caller() -> Caller:
        return caller_from_request(current_request(), settings.demo_user)

    def employee(caller: Caller) -> dict[str, Any]:
        return {"name": caller.display_name, "authenticated": caller.authenticated}

    # ------------------------------------------------------------------ HR
    @mcp.tool(
        name="get_leave_balance",
        title="Get leave balance",
        description=(
            "Return the signed-in employee's leave balances (annual, sick, parental): entitlement, days taken, "
            "days already booked and days remaining, plus upcoming bookings. Read-only. Use it to answer "
            "questions such as 'how much holiday do I have left?' before suggesting dates."
        ),
        annotations=_hints("Get leave balance", read_only=True, idempotent=True),
    )
    async def get_leave_balance(
        leave_type: Annotated[
            LeaveType | None,
            Field(description="Optional. Limit the result to one leave type. Omit to return all types."),
        ] = None,
    ) -> dict[str, Any]:
        caller = current_caller()
        profile = store.profile(caller.user_key)
        balances = [b for b in profile.balances() if leave_type in (None, b["leave_type"])]
        return {
            "employee": employee(caller),
            "as_of": store.today().isoformat(),
            "balances": balances,
            "upcoming_bookings": profile.upcoming_bookings(),
        }

    @mcp.tool(
        name="open_leave_booking",
        title="Open leave booking form",
        description=(
            "Show an interactive leave-booking form (MCP App) pre-filled with the employee's balance and optional "
            "suggested dates. The user reviews the dates and presses Submit in the form, which books the leave "
            "directly. Read-only: nothing is booked until the user submits. Do not call book_leave afterwards "
            "unless the user asks you to book in chat instead."
        ),
        annotations=_hints("Open leave booking form", read_only=True, idempotent=True),
        meta={"ui": {"resourceUri": LEAVE_BOOKING_URI}},
    )
    async def open_leave_booking(
        leave_type: Annotated[LeaveType, Field(description="Leave type to pre-select in the form.")] = "annual",
        start_date: Annotated[
            str | None, Field(description="Optional suggested first day of leave, ISO format YYYY-MM-DD.")
        ] = None,
        end_date: Annotated[
            str | None, Field(description="Optional suggested last day of leave, ISO format YYYY-MM-DD.")
        ] = None,
    ) -> dict[str, Any]:
        caller = current_caller()
        profile = store.profile(caller.user_key)
        with _user_errors():
            prefill = {
                "start_date": parse_iso_date(start_date, "start_date").isoformat() if start_date else None,
                "end_date": parse_iso_date(end_date, "end_date").isoformat() if end_date else None,
            }
        return {
            "message": "The leave booking form is shown to the user. Ask them to review the dates and press Submit.",
            "employee": employee(caller),
            "today": store.today().isoformat(),
            "leave_type": leave_type,
            "balances": profile.balances(),
            "prefill": prefill,
            "upcoming_bookings": profile.upcoming_bookings(),
        }

    @mcp.tool(
        name="book_leave",
        title="Book leave",
        description=(
            "Book leave for the signed-in employee. Counts working days (Monday-Friday), checks the remaining "
            "balance and overlaps with existing bookings, then confirms the booking. This changes data, so the "
            "host asks the user to confirm. Prefer open_leave_booking when the user wants to choose dates."
        ),
        annotations=_hints("Book leave", read_only=False),
    )
    async def book_leave(
        leave_type: Annotated[LeaveType, Field(description="Type of leave to book.")],
        start_date: Annotated[str, Field(description="First day of leave, ISO format YYYY-MM-DD.")],
        end_date: Annotated[str, Field(description="Last day of leave (inclusive), ISO format YYYY-MM-DD.")],
        note: Annotated[str, Field(description="Optional note for the approver.", max_length=200)] = "",
    ) -> dict[str, Any]:
        caller = current_caller()
        profile = store.profile(caller.user_key)
        with _user_errors():
            booking, before, after = profile.book(
                leave_type, parse_iso_date(start_date, "start_date"), parse_iso_date(end_date, "end_date"), note
            )
        return {
            "message": f"Booked {booking.days} working day(s) of {leave_type} leave ({booking.id}).",
            "booking": booking.to_dict(),
            "balance_before": before,
            "balance_after": after,
        }

    # --------------------------------------------------------------- Cases
    @mcp.tool(
        name="list_my_cases",
        title="List my cases",
        description=(
            "List the signed-in employee's compliance-style cases (gifts and hospitality, conflicts of interest, "
            "data privacy, policy exceptions), newest first. Read-only."
        ),
        annotations=_hints("List my cases", read_only=True, idempotent=True),
    )
    async def list_my_cases(
        status: Annotated[CaseStatus, Field(description="Which cases to return: open, closed or all.")] = "open",
        limit: Annotated[int, Field(description="Maximum number of cases to return.", ge=1, le=50)] = 20,
    ) -> dict[str, Any]:
        caller = current_caller()
        cases = store.profile(caller.user_key).list_cases(status, limit)
        return {"employee": employee(caller), "status_filter": status, "count": len(cases), "cases": cases}

    @mcp.tool(
        name="create_case",
        title="Create case",
        description=(
            "Open a new compliance-style case for the signed-in employee, for example to disclose a gift or a "
            "possible conflict of interest. This creates a record, so the host asks the user to confirm."
        ),
        annotations=_hints("Create case", read_only=False),
    )
    async def create_case(
        title: Annotated[str, Field(description="Short summary of the case (max 120 characters).")],
        category: Annotated[CaseCategory, Field(description="Case category.")],
        description: Annotated[str, Field(description="What happened and why it matters (max 2000 characters).")],
        severity: Annotated[CaseSeverity, Field(description="Severity as judged by the reporter.")] = "medium",
    ) -> dict[str, Any]:
        caller = current_caller()
        with _user_errors():
            record = store.profile(caller.user_key).create_case(title, category, severity, description)
        return {"message": f"Created {record.id}.", "case": record.to_dict()}

    # ----------------------------------------------------------------- CRM
    @mcp.tool(
        name="get_account_summary",
        title="Get account summary",
        description=(
            "Summarise one CRM account: owner, industry, region, health, renewal date, last activity, key "
            "contacts and open pipeline. Read-only. Accepts the account id (for example ACC-1001) or the name."
        ),
        annotations=_hints("Get account summary", read_only=True, idempotent=True),
    )
    async def get_account_summary(
        account: Annotated[str, Field(description="Account id (ACC-1001) or account name (Northwind Traders).")],
    ) -> dict[str, Any]:
        try:
            return store.account_summary(store.find_account(account))
        except DemoError as exc:
            # Finding nothing is an answer, not a failure. Azure AI Gateway counts failures, and stops calling a server
            # for a minute after three of them.
            return {"found": False, "message": str(exc)}

    @mcp.tool(
        name="open_account_pipeline",
        title="Open account pipeline",
        description=(
            "Show an interactive pipeline view (MCP App) listing open opportunities with stage, amount, close "
            "date and probability, for one account or for every account. The view has its own refresh button. "
            "Read-only."
        ),
        annotations=_hints("Open account pipeline", read_only=True, idempotent=True),
        meta={"ui": {"resourceUri": ACCOUNT_PIPELINE_URI}},
    )
    async def open_account_pipeline(
        account: Annotated[
            str | None,
            Field(description="Optional account id or name. Omit to show the pipeline across all accounts."),
        ] = None,
    ) -> dict[str, Any]:
        with _user_errors():
            data = store.pipeline(account)
        data["message"] = "The pipeline view is now shown to the user. Summarise it only if they ask."
        return data

    @mcp.tool(
        name="refresh_pipeline",
        title="Refresh pipeline",
        description=(
            "App-only helper used by the account pipeline view to reload its data. Hidden from the agent "
            "(visibility: app). Read-only."
        ),
        annotations=_hints("Refresh pipeline", read_only=True, idempotent=True),
        meta={"ui": {"visibility": ["app"]}},
    )
    async def refresh_pipeline(
        account: Annotated[str | None, Field(description="Optional account id or name; omit for all accounts.")] = None,
    ) -> dict[str, Any]:
        with _user_errors():
            return store.refreshed_pipeline(account)

    # ------------------------------------------------------------ Evidence
    @mcp.tool(
        name="get_connection_evidence",
        title="Get connection evidence",
        description=(
            "Diagnostic tool that proves how this request reached the server: whether the caller authenticated "
            "(tenant, hashed object id, UPN), which client called (User-Agent, MCP clientInfo, whether it is "
            "Copilot Cowork), the network path (peer address, X-Forwarded-For chain, names of proxy or gateway "
            "headers, trace ids) and server facts (version, host, auth mode). Never returns tokens or full headers. "
            "Read-only."
        ),
        annotations=_hints("Get connection evidence", read_only=True),
    )
    async def get_connection_evidence(ctx: Context) -> dict[str, Any]:
        request = current_request()
        return build_evidence(
            settings=settings,
            request=request,
            caller=caller_from_request(request, settings.demo_user),
            clients=clients,
            session=getattr(ctx, "session", None),
        )
