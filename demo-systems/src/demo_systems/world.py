"""The made-up company that every demo system belongs to.

Contoso makes devices for the workplace. All systems share these colleagues, customers, suppliers and products, so a
person has the same job in the HR system as on the project board. Every name is made up or one of Microsoft's own
fictional names.
"""

from __future__ import annotations

from dataclasses import dataclass, replace

COMPANY = "Contoso"
DOMAIN = "contoso.com"

# Whoever signs in takes this person's place. So anything that should be "mine" in a demo belongs to this name: open
# approvals, own projects, own time off.
SEAT = "Robin Kline"


@dataclass(frozen=True)
class Site:
    city: str
    country: str
    code: str  # ISO country code
    currency: str
    office: str


SITES = {
    s.city: s
    for s in (
        Site("Seattle", "United States", "US", "USD", "Headquarters"),
        Site("Louisville", "United States", "US", "USD", "Louisville plant"),
        Site("San Diego", "United States", "US", "USD", "San Diego studio"),
        Site("London", "United Kingdom", "GB", "GBP", "London office"),
        Site("Munich", "Germany", "DE", "EUR", "Munich office"),
        Site("Singapore", "Singapore", "SG", "SGD", "Singapore office"),
    )
}


@dataclass(frozen=True)
class Colleague:
    number: int
    name: str
    job: str
    department: str
    city: str
    manager: str  # A name. Empty for the president.
    joined: int  # Days before today
    level: int  # 1 is an assistant, 7 the president
    email: str = ""

    @property
    def site(self) -> Site:
        return SITES[self.city]

    @property
    def first_name(self) -> str:
        return self.name.split()[0]

    @property
    def last_name(self) -> str:
        return self.name.split()[-1]


def _address(name: str) -> str:
    return f"{name.lower().replace(' ', '.')}@{DOMAIN}"


def _people() -> tuple[Colleague, ...]:
    rows = (
        ("Patti Fernandez", "President", "Executive", "Seattle", "", 4015, 7),
        ("Debra Berger", "Executive Assistant", "Executive", "Seattle", "Patti Fernandez", 2230, 2),
        ("Joni Sherman", "Legal Counsel", "Legal", "Seattle", "Patti Fernandez", 1620, 4),
        # Workplace products
        (SEAT, "Director of Workplace Products", "Product", "Seattle", "Patti Fernandez", 1905, 6),
        ("Lidia Holloway", "Product Manager", "Product", "Seattle", SEAT, 1330, 4),
        ("Irvin Sayers", "Project Manager", "Product", "Seattle", SEAT, 990, 4),
        ("Grady Archie", "Product Designer", "Product", "San Diego", SEAT, 760, 3),
        ("Henrietta Mueller", "Software Developer", "Product", "Munich", SEAT, 415, 3),
        # Marketing and sales
        ("Miriam Graham", "Vice President, Marketing and Sales", "Marketing", "San Diego", "Patti Fernandez", 2790, 6),
        ("Megan Bowen", "Marketing Manager", "Marketing", "San Diego", "Miriam Graham", 1490, 5),
        ("Alex Wilber", "Marketing Specialist", "Marketing", "San Diego", "Megan Bowen", 620, 2),
        ("Nina Okafor", "Content Designer", "Marketing", "London", "Megan Bowen", 845, 3),
        ("Priya Raman", "Sales Manager", "Sales", "London", "Miriam Graham", 1750, 5),
        ("Isaiah Langer", "Account Executive", "Sales", "San Diego", "Priya Raman", 1105, 3),
        ("Marcus Lee", "Account Executive", "Sales", "Seattle", "Priya Raman", 700, 3),
        ("Sofia Keller", "Account Executive", "Sales", "Munich", "Priya Raman", 530, 3),
        ("Adele Vance", "Retail Manager", "Retail", "Seattle", "Miriam Graham", 2010, 5),
        ("Christie Cline", "Retail Buyer", "Retail", "Seattle", "Adele Vance", 1215, 3),
        ("Lynne Robbins", "Retail Planner", "Retail", "Seattle", "Adele Vance", 890, 3),
        # Operations and manufacturing
        ("Nestor Wilke", "Director of Operations", "Operations", "Seattle", "Patti Fernandez", 2540, 6),
        ("Daniel Osei", "Procurement Manager", "Operations", "Seattle", "Nestor Wilke", 1390, 5),
        ("Hana Suzuki", "Buyer", "Operations", "Singapore", "Daniel Osei", 640, 3),
        ("Oliver Brandt", "Logistics Coordinator", "Operations", "Munich", "Nestor Wilke", 1010, 3),
        ("Carla Mendes", "Facilities Manager", "Operations", "London", "Nestor Wilke", 1860, 4),
        ("Lee Gu", "Director of Manufacturing", "Manufacturing", "Louisville", "Patti Fernandez", 3105, 6),
        ("Johanna Lorenz", "Senior Engineer", "Manufacturing", "Louisville", "Lee Gu", 2105, 4),
        ("Walt Perkins", "Plant Supervisor", "Manufacturing", "Louisville", "Lee Gu", 2870, 4),
        ("Rosalind Meyer", "Quality Lead", "Manufacturing", "Louisville", "Lee Gu", 1280, 4),
        # People, finance and IT
        ("Diego Siciliani", "Head of People", "Human Resources", "London", "Patti Fernandez", 1980, 6),
        ("Emma Clarke", "HR Business Partner", "Human Resources", "London", "Diego Siciliani", 1145, 4),
        ("Yusuf Demir", "Recruiter", "Human Resources", "Munich", "Diego Siciliani", 505, 3),
        ("Amira Haddad", "Chief Financial Officer", "Finance", "Seattle", "Patti Fernandez", 2320, 6),
        ("Pradeep Gupta", "Senior Accountant", "Finance", "Seattle", "Amira Haddad", 1560, 4),
        ("Lena Hoffmann", "Accounts Payable Specialist", "Finance", "Munich", "Amira Haddad", 730, 3),
        ("Allan Deyoung", "Head of IT and Security", "IT", "Seattle", "Patti Fernandez", 2410, 6),
        ("Samira Nasser", "Service Desk Lead", "IT", "Seattle", "Allan Deyoung", 1190, 4),
        ("Kenji Mori", "Systems Engineer", "IT", "Singapore", "Allan Deyoung", 860, 3),
        ("Felix Andersson", "Security Analyst", "IT", "London", "Allan Deyoung", 480, 3),
    )
    return tuple(Colleague(21001 + i, *row, email=_address(row[0])) for i, row in enumerate(rows))


PEOPLE = _people()
_BY_NAME = {p.name: p for p in PEOPLE}


def colleague(name: str) -> Colleague:
    """One colleague by full name. For seeds, where a wrong name is a mistake in the code."""
    return _BY_NAME[name]


def reports_of(name: str) -> list[Colleague]:
    return [p for p in PEOPLE if p.manager == name]


def signed_in(name: str, email: str) -> Colleague:
    """The signed-in person, with the job of whoever holds the seat."""
    seat = colleague(SEAT)
    name = name.strip() or SEAT
    me = replace(seat, name=name, email=email.strip() or _address(name))
    other = namesake(me)
    return replace(me, manager=SEAT) if other and other.name == seat.manager else me


def namesake(me: Colleague) -> Colleague | None:
    """The colleague with the same name as the signed-in person, if there is one.

    Microsoft's demo tenants have users called Megan Bowen and Adele Vance, and so does Contoso. They still take the
    seat, because the questions are written for it. Their namesake is called Robin Kline for as long as they look.
    """
    return next((p for p in PEOPLE if p.name.casefold() == me.name.casefold() and p.name != SEAT), None)


def swaps(me: Colleague) -> list[tuple[str, str]]:
    """What has to be read differently while this person holds the seat: from the name in the records to theirs."""
    seat = colleague(SEAT)
    if me.name == seat.name:
        return []
    pairs = [(seat.email, me.email), (seat.name, me.name)]
    if other := namesake(me):
        pairs += [(other.email, seat.email), (other.name, seat.name)]
        # Alone, a first name such as Lee or Diego could also be somebody's last name, or part of San Diego.
        taken = {word for n in [p.name for p in PEOPLE if p != other] + list(SITES) for word in n.split()}
        if other.first_name not in taken:
            pairs.append((other.first_name, seat.first_name))
    return pairs


def _domain(company: str) -> str:
    return "".join(ch for ch in company.lower() if ch.isalnum()) + ".example"


def email_at(company: str, person: str) -> str:
    """An address at a customer or supplier. Names under .example can never belong to anybody."""
    return f"{person.lower().replace(' ', '.')}@{_domain(company)}"


@dataclass(frozen=True)
class Customer:
    number: int
    name: str
    industry: str
    city: str
    country: str
    code: str
    currency: str
    owner: str  # Account executive
    employees: int
    contacts: tuple[tuple[str, str], ...]  # Name and job title


_CUSTOMERS = (
    ("Northwind Traders", "Food wholesale", "Leeds", "United Kingdom", "GB", "GBP", "Priya Raman", 2400),
    ("Fabrikam", "Industrial machinery", "Chicago", "United States", "US", "USD", "Isaiah Langer", 5200),
    ("Adventure Works Cycles", "Sporting goods", "Denver", "United States", "US", "USD", "Isaiah Langer", 860),
    ("Tailspin Toys", "Toys and games", "Austin", "United States", "US", "USD", "Marcus Lee", 640),
    ("Woodgrove Bank", "Banking", "New York", "United States", "US", "USD", "Marcus Lee", 11800),
    ("Humongous Insurance", "Insurance", "Hartford", "United States", "US", "USD", "Marcus Lee", 7300),
    ("Alpine Ski House", "Hotels and leisure", "Innsbruck", "Austria", "AT", "EUR", "Sofia Keller", 410),
    ("Lucerne Publishing", "Media", "Lucerne", "Switzerland", "CH", "CHF", "Sofia Keller", 350),
    ("Wide World Importers", "Import and trade", "Rotterdam", "Netherlands", "NL", "EUR", "Sofia Keller", 1900),
    ("Margie's Travel", "Travel", "Dublin", "Ireland", "IE", "EUR", "Priya Raman", 280),
    ("Bellows College", "Education", "Boston", "United States", "US", "USD", "Isaiah Langer", 1500),
    ("Relecloud", "Telecommunications", "Singapore", "Singapore", "SG", "SGD", "Priya Raman", 3400),
    ("City Power & Light", "Utilities", "Leeds", "United Kingdom", "GB", "GBP", "Priya Raman", 4100),
    ("Fourth Coffee", "Coffee shops", "Vancouver", "Canada", "CA", "CAD", "Marcus Lee", 920),
)
_CONTACTS = {
    "Northwind Traders": (("Dana Whitfield", "Head of Procurement"), ("Imran Shah", "IT Manager")),
    "Fabrikam": (("Ola Nwosu", "Vice President, Operations"), ("Greta Lindqvist", "Workplace Manager")),
    "Adventure Works Cycles": (("Theo Marsh", "Chief Operating Officer"),),
    "Tailspin Toys": (("Lucia Alvarez", "Chief Financial Officer"), ("Ben Tran", "Office Manager")),
    "Woodgrove Bank": (("Helena Ruiz", "Director of Workplace Services"), ("Arjun Patel", "Lead Architect")),
    "Humongous Insurance": (("Colette Dubois", "Head of Facilities"),),
    "Alpine Ski House": (("Matthias Gruber", "Managing Director"),),
    "Lucerne Publishing": (("Noemi Frei", "Head of IT"),),
    "Wide World Importers": (("Pieter Bakker", "Purchasing Director"), ("Anouk Visser", "Accounts Payable Lead")),
    "Margie's Travel": (("Margie Doyle", "Owner"),),
    "Bellows College": (("Ruth Ellison", "Director of Classroom Technology"),),
    "Relecloud": (("Wei Ling Tan", "Head of Workplace"), ("Jonas Berg", "Partner Manager")),
    "City Power & Light": (("Graham Holt", "Building Services Manager"),),
    "Fourth Coffee": (("Yara Costa", "Operations Lead"),),
}
CUSTOMERS = tuple(Customer(30001 + i, *row, contacts=_CONTACTS[row[0]]) for i, row in enumerate(_CUSTOMERS))


@dataclass(frozen=True)
class Supplier:
    number: int
    name: str
    supplies: str
    city: str
    country: str
    code: str
    currency: str
    terms: int  # Days to pay
    rating: float  # Out of 5
    contact: str


_SUPPLIERS = (
    ("Litware", "Electronic components", "Dallas", "United States", "US", "USD", 45, 4.6, "Kim Abercrombie"),
    ("VanArsdel", "Metal housings", "Detroit", "United States", "US", "USD", 30, 4.1, "Sean Alexander"),
    ("Trey Research", "Testing and certification", "Cambridge", "United Kingdom", "GB", "GBP", 30, 4.8, "Fiona Reid"),
    ("A. Datum Corporation", "Laptops and servers", "Toronto", "Canada", "CA", "CAD", 30, 4.3, "Luc Tremblay"),
    ("Consolidated Messenger", "Freight and parcels", "Memphis", "United States", "US", "USD", 14, 3.7, "Terry Adams"),
    ("Graphic Design Institute", "Packaging and print", "Berlin", "Germany", "DE", "EUR", 30, 4.5, "Jana Winkler"),
    ("First Up Consultants", "Consulting", "Chicago", "United States", "US", "USD", 60, 4.0, "Reed Koch"),
    ("The Phone Company", "Mobile and internet", "Seattle", "United States", "US", "USD", 30, 3.4, "Phyllis Harris"),
    ("Southridge Video", "Film and events", "Portland", "United States", "US", "USD", 30, 4.7, "Maria Cameron"),
    ("Best For You Organics", "Catering", "Seattle", "United States", "US", "USD", 14, 4.4, "Jim Hance"),
    ("Proseware", "Software", "London", "United Kingdom", "GB", "GBP", 30, 4.2, "Rohan Iyer"),
)
SUPPLIERS = tuple(Supplier(17300001 + i, *row) for i, row in enumerate(_SUPPLIERS))


@dataclass(frozen=True)
class Product:
    code: str
    name: str
    family: str
    price: float  # List price in US dollars
    cost: float
    stock: int


PRODUCTS = tuple(
    Product(*row)
    for row in (
        ("CS-200", "Contoso Room Speaker", "Meeting rooms", 349.00, 148.20, 412),
        ("CS-500", "Contoso Room Bar", "Meeting rooms", 1299.00, 612.50, 86),
        ("CE-21", "Contoso Door Display", "Meeting rooms", 259.00, 117.40, 154),
        ("CH-70", "Contoso Wireless Headset", "Personal devices", 189.00, 71.90, 1240),
        ("CW-30", "Contoso Webcam", "Personal devices", 119.00, 43.10, 905),
        ("CD-40", "Contoso Desk Dock", "Desks", 229.00, 96.30, 38),
        ("CP-27", "Contoso Display 27", "Desks", 379.00, 201.00, 267),
        ("CP-34", "Contoso Curved Display 34", "Desks", 649.00, 355.70, 61),
        ("CN-10", "Contoso Presence Sensor", "Buildings", 79.00, 24.60, 2310),
        ("CA-12", "Contoso Air Monitor", "Buildings", 149.00, 58.80, 0),
        ("CU-65", "Contoso Charger 65 W", "Accessories", 45.00, 15.20, 3150),
        ("CC-02", "Contoso USB-C Cable 2 m", "Accessories", 15.00, 3.40, 5480),
    )
)

# ---- Stories ---------------------------------------------------------------------------------------------------------
#
# What is going on at Contoso right now. Each system tells its own part, so that a person can follow one thread through
# several of them: "Why is City Power & Light stuck?" has pieces on the board, in the CRM and at the service desk.
# Numbers are days from today.

LAUNCH = 52
"""Room Bar 2 goes on sale. The certification samples at Trey Research are late, and they hold up everything else."""

NEW_HIRE = "Maya Fischer"
NEW_HIRE_JOB = "Software Developer"
NEW_HIRE_CITY = "Munich"
NEW_HIRE_START = 14
"""Joins the seat's team, reporting to them. The offer is signed. Laptop, accounts and a buddy are still open."""

DOCK_DELIVERY = 21
"""The Desk Dock (CD-40) is nearly sold out: 38 left. Litware delivers 600 more on this day, a week late."""

CITY_POWER = "City Power & Light"
"""Wants 28 rooms, about 86,000 pounds. Their security team asks for the penetration test, which Felix Andersson has."""

BLOCKED_INVOICE = "LW-88213"
BLOCKED_INVOICE_AMOUNT = 48_720.00
BLOCKED_INVOICE_AGREED = 46_400.00
"""An invoice from Litware for speaker drivers. It is 2,320 dollars more than the order says, so payment is blocked."""

LONDON_MOVE = 33
"""The London office moves over a weekend. Carla Mendes runs it, and Kenji Mori builds the new network."""

TRIP_CITY = "Munich"
TRIP_START, TRIP_END = -13, -10
"""The seat visited the Munich team. The hotel receipt is still missing from the expenses."""
