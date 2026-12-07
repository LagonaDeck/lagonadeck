from dataclasses import dataclass
from html import escape
from pathlib import Path
from string import Template
from typing import Annotated, Literal
from urllib.parse import urlencode
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field
from pydantic.alias_generators import to_camel

TEMPLATES = Path(__file__).parent / "templates"

# Ces textes vont dans le sujet : un retour à la ligne y ajouterait un en-tête.
SingleLine = Annotated[str, Field(min_length=1, pattern=r"^[^\x00-\x1f\x7f]+$")]
ProductName = Annotated[str, Field(min_length=1, max_length=200)]

DORMANT_DAYS = 90


@dataclass(frozen=True)
class Content:
    subject: str
    text: str
    html: str


def render(template: str, subject: str, variables: dict[str, str]) -> Content:
    text = Template((TEMPLATES / f"{template}.txt").read_text("utf-8"))
    html = Template((TEMPLATES / f"{template}.html").read_text("utf-8"))
    escaped = {name: escape(value) for name, value in variables.items()}
    return Content(
        subject=subject,
        text=text.substitute(variables),
        html=html.substitute(escaped),
    )


class MailRequest(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")

    to: EmailStr


class AccountConfirmation(MailRequest):
    template: Literal["account-confirmation"]
    username: Annotated[SingleLine, Field(max_length=30)]
    token: str = Field(pattern=r"^[A-Za-z0-9_-]+$", max_length=128)

    def content(self, app_url: str) -> Content:
        query = urlencode({"token": self.token})
        return render(
            self.template,
            "Confirmez votre adresse e-mail",
            {"username": self.username, "link": f"{app_url}/confirm-email?{query}"},
        )


class WorkspaceInvitation(MailRequest):
    template: Literal["workspace-invitation"]
    organization_name: Annotated[SingleLine, Field(max_length=100)]
    inviter_username: Annotated[SingleLine, Field(max_length=30)]
    # Sans compte, l'invité s'inscrit d'abord avec l'adresse invitée.
    has_account: bool

    def content(self, app_url: str) -> Content:
        link = (
            f"{app_url}/app"
            if self.has_account
            else f"{app_url}/signup?{urlencode({'email': self.to})}"
        )
        return render(
            self.template,
            f"{self.inviter_username} vous invite sur {self.organization_name}",
            {
                "organization": self.organization_name,
                "inviter": self.inviter_username,
                "link": link,
            },
        )


# `count` exemplaires (stock inactif) ou produits (hausse), dont 3 au plus sont
# nommés : le même texte que la cloche de l'app.
class Alert(MailRequest):
    username: Annotated[SingleLine, Field(max_length=30)]
    organization_name: Annotated[SingleLine, Field(max_length=100)]
    count: int = Field(ge=1)

    def alert(self, title: str, detail: str, names: list[str], link: str) -> Content:
        products = f"{self.count} produit{'s' if self.count > 1 else ''}"
        listed = ", ".join(names) + ("…" if self.count > len(names) else "")
        return render(
            "alert",
            f"{title} sur {self.organization_name}",
            {
                "title": title,
                "username": self.username,
                "organization": self.organization_name,
                "summary": f"{products} {detail} : {listed}",
                "link": link,
            },
        )


class StockDormant(Alert):
    template: Literal["stock-dormant"]
    products: list[ProductName] = Field(min_length=1, max_length=3)

    def content(self, app_url: str) -> Content:
        # Le widget « Stock dormant » du tableau de bord les liste.
        return self.alert(
            "Stock inactif",
            f"en stock depuis plus de {DORMANT_DAYS} jours",
            self.products,
            f"{app_url}/app",
        )


class RisingPrice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: ProductName
    trend: float = Field(gt=0)
    avg30: float = Field(gt=0)

    def __str__(self) -> str:
        rise = round((self.trend / self.avg30 - 1) * 100)
        return f"{self.name} {self.trend:.2f} € (+{rise} %)"


class PriceRising(Alert):
    template: Literal["price-rising"]
    products: list[RisingPrice] = Field(min_length=1, max_length=3)

    def content(self, app_url: str) -> Content:
        return self.alert(
            "Hausse de prix",
            "au-dessus de leur moyenne sur 30 jours",
            [str(product) for product in self.products],
            f"{app_url}/app/inventory",
        )


Mail = Annotated[
    AccountConfirmation | WorkspaceInvitation | StockDormant | PriceRising,
    Field(discriminator="template"),
]


class SendMail(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid")

    event_id: UUID
    mail: Mail


# Enveloppe des événements émis par un ClientRMQ NestJS.
class Event(BaseModel):
    pattern: Literal["mail.send"]
    data: SendMail
